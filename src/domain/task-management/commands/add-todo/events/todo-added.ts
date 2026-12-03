import {NamedEvent} from "@lib/types/message";

export type TodoAdded = NamedEvent<'TaskManagement.TodoAdded', {
  readonly todoId: string;
  readonly title: string;
  readonly owner: string;
  readonly deadline?: Date;
}>;
