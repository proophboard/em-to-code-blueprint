/**
 * Helpers for blackbox integration tests of a context, derived from Exploration Mode scenarios.
 * See specs/scenarios/skill-draft-scenario-test-writer.md
 *
 * Covers the boilerplate that is identical for every scenario of a context: fresh in-memory stores, deterministic
 * clock, silent logger, seeding of the scenario's initial state and events, dispatching commands and asking queries.
 * A test then only describes the flow (dispatch / query) and the pinned expectations.
 *
 * Service keys are the blueprint conventions of <context>/services.ts.
 */
import {initializeMessageFactory, messageFactory} from "@lib/message-factory/message-factory";
import {InMemoryEventStore} from "@lib/event-store/in-memory-event-store";
import {InMemoryDocumentStore} from "@lib/document-store/in-memory-document-store";
import {InMemoryMultiModelStore} from "@lib/multi-model-store/in-memory-multi-model-store";
import {NoOpFilesystem} from "@lib/filesystem/no-op-file-system";
import {asyncIteratorToArray} from "@lib/helpers/async-iterator-to-array";
import {toSnake} from "@lib/helpers/snake";
import {InformationFlowLogger} from "@lib/information-flow-logger/information-flow-logger";
import {CollectionRegistry} from "@lib/types/collection-registry";
import {Command, Event, MessageMeta, Query} from "@lib/types/message";
import {ServiceRegistry} from "@lib/types/service-registry";
import {ControllableClock} from "./controllable-clock";

export const SERVICE_KEY_EVENT_STORE = "event-store";
export const SERVICE_KEY_DOCUMENT_STORE = "document-store";
export const SERVICE_KEY_MULTI_MODEL_STORE = "multi-model-store";
export const SERVICE_KEY_INFORMATION_FLOW_LOGGER = "information-flow-logger";

/** The public surface of a context (default export of <context>/index.ts) */
export type ScenarioContext = {
  handle: (cmd: Command) => Promise<unknown>;
  resolve: (query: Query) => Promise<unknown>;
  /** Present when the context tracks in-process automations */
  settle?: () => Promise<unknown[]>;
}

export type ScenarioKitOptions = {
  context: ScenarioContext;
  /** PascalCase name used in the registries, e.g. "AdventVibes". Prefixed to command, query and event names without a dot */
  contextName: string;
  services: ServiceRegistry;
  /** scenario.clock */
  clock: string;
  /** Collection registry of the context (collections.ts), used to seed initialState */
  collections?: CollectionRegistry;
  /**
   * Context key of the scenario's initialState, if it differs from contextName.
   * (The model can be named differently than the code, which is a modeling problem worth fixing, not hiding)
   */
  stateContextName?: string;
  /**
   * When the real docId is not the registry identifier (e.g. a combined key like `${party}-${person}`).
   * Keyed by "Context.Information"
   */
  docIds?: Record<string, (doc: Record<string, unknown>) => string>;
  /** Event stream of the context, defaults to <context_name_snake>_stream */
  streamName?: string;
  /** Message metadata that is always sent, e.g. an authenticated user */
  meta?: MessageMeta;
  logger?: InformationFlowLogger;
}

export type ScenarioSeed = {
  /** scenario.initialState: {Context: {Information: value}} */
  initialState?: Record<string, Record<string, unknown>>;
  /** scenario.seededEvents. Appended to the stream, NOT projected (same as the Exploration runtime, projections come from initialState) */
  seededEvents?: Array<{ name: string; context?: string; payload?: Record<string, unknown> }>;
}

const silentLogger = {
  logCommand: () => {}, logEvent: () => {}, logInformation: () => {}, logAutomation: () => {},
  logHotspot: () => {}, logService: () => {}, error: () => {}, info: () => {}, debug: () => {}, warn: () => {},
} as unknown as InformationFlowLogger;

export const createScenarioKit = (options: ScenarioKitOptions) => {
  const {context, contextName, services} = options;
  const stateContext = options.stateContextName ?? contextName;
  const streamName = options.streamName ?? `${toSnake(contextName)}_stream`;
  const clock = new ControllableClock(options.clock);

  let es: InMemoryEventStore;
  let ds: InMemoryDocumentStore;
  let meta: MessageMeta = {...(options.meta ?? {})};
  let uuidCounter = 0;

  const qualify = (name: string): string => name.includes(".") ? name : `${contextName}.${name}`;

  /** Model names are display names ("Guest Signed In"), the registries use "AdventVibes.GuestSignedIn" */
  const qualifyEvent = (name: string, eventContext?: string): string => {
    if (name.includes(".")) {
      return name;
    }

    const prefix = eventContext ? eventContext.replace(/\s+/g, "") : contextName;

    return `${prefix}.${name.replace(/\s+/g, "")}`;
  }

  const seedInitialState = async (state: Record<string, unknown>) => {
    for (const [information, value] of Object.entries(state)) {
      const key = `${stateContext}.${information}`;
      const entry = options.collections?.[key];

      if (Array.isArray(value) && entry) {
        for (const doc of value as Array<Record<string, unknown>>) {
          const docId = options.docIds?.[key] ? options.docIds[key](doc) : doc[entry.identifier];

          if (typeof docId !== "string" && typeof docId !== "number") {
            throw new Error(`Cannot seed ${key}: document has no "${entry.identifier}" to use as docId: ${JSON.stringify(doc)}`);
          }

          await ds.addDoc(entry.collection, String(docId), doc);
        }
        continue;
      }

      // Not a registered collection: assumed to be set by the application layer (e.g. the authenticated user), sent as message metadata
      meta = {...meta, [information]: value};
    }
  }

  return {
    clock,

    get meta(): MessageMeta {
      return meta;
    },

    get eventStore(): InMemoryEventStore {
      return es;
    },

    get documentStore(): InMemoryDocumentStore {
      return ds;
    },

    /**
     * Fresh in-memory stores, clock reset to the scenario clock, then the seed. Call in beforeEach.
     * The stores replace the services of the context, nothing is written to disk.
     */
    async boot(seed: ScenarioSeed = {}): Promise<void> {
      es = new InMemoryEventStore(new NoOpFilesystem());
      ds = new InMemoryDocumentStore(new NoOpFilesystem());
      meta = {...(options.meta ?? {})};
      uuidCounter = 0;

      services.set(SERVICE_KEY_EVENT_STORE, es);
      services.set(SERVICE_KEY_DOCUMENT_STORE, ds);
      services.set(SERVICE_KEY_MULTI_MODEL_STORE, new InMemoryMultiModelStore(es, ds));
      services.set(SERVICE_KEY_INFORMATION_FLOW_LOGGER, options.logger ?? silentLogger);

      clock.set(options.clock);
      // Message uuids are deterministic but not meant to be asserted (the factory uses one per message)
      initializeMessageFactory(clock, {
        generate: () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, "0")}`
      });

      await seedInitialState(seed.initialState?.[stateContext] ?? {});

      for (const seeded of seed.seededEvents ?? []) {
        await es.appendTo(streamName, [
          messageFactory().makeEvent(qualifyEvent(seeded.name, seeded.context), seeded.payload ?? {}, meta)
        ]);
      }
    },

    /**
     * Send a command through the public surface. Waits for in-process automations (if the context has settle())
     * and fails when one of them failed. Rejections of the command itself are thrown as is.
     */
    async dispatch(name: string, payload: Record<string, unknown>, commandMeta?: MessageMeta): Promise<unknown> {
      const result = await context.handle(messageFactory().makeCommand(qualify(name), payload, {...meta, ...commandMeta}));

      const failures = context.settle ? await context.settle() : [];

      if (failures.length > 0) {
        throw new Error(`${failures.length} automation(s) failed after ${name}: ${failures.map(f => f instanceof Error ? f.message : String(f)).join("; ")}`);
      }

      return result;
    },

    /** Ask a query through the public surface. Use clock.atTime() to ask at another point in time */
    async query(name: string, payload: Record<string, unknown> = {}, queryMeta?: MessageMeta): Promise<unknown> {
      return context.resolve(messageFactory().makeQuery(qualify(name), payload, {...meta, ...queryMeta}));
    },

    /** All events of the context stream */
    async events(): Promise<Event[]> {
      return asyncIteratorToArray(await es.load(streamName));
    },

    /** Events that were appended while `act` ran ("events" expectations) */
    async eventsRecordedBy(act: () => Promise<unknown>): Promise<Event[]> {
      const before = (await asyncIteratorToArray(await es.load(streamName))).length;
      await act();
      return (await asyncIteratorToArray(await es.load(streamName))).slice(before);
    },

    /** Read a stored document ("stored" view of an information expectation) */
    async doc<D extends object = Record<string, unknown>>(collection: string, docId: string): Promise<D | null> {
      return ds.getDoc<D>(collection, docId);
    },

    /** Compact form of events for assertions: name without noise (uuid, createdAt) */
    summarize(events: Event[]): Array<{ name: string; payload: unknown }> {
      return events.map(e => ({name: e.name, payload: e.payload}));
    },
  };
}
