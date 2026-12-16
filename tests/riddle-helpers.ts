import type {Locator} from '@playwright/test';

/** Pick a value in a logic cell: open its list, then choose the option (or "Clear"). */
export async function pickCell(board:Locator,cell:string,value:string) {
  await board.getByRole('button',{name:new RegExp(`^${cell}:`)}).click();
  await board.getByRole('option',{name:value,exact:true}).click();
}

/** Pick the first legal value in a logic cell. */
export async function pickFirst(board:Locator,cell:string) {
  await board.getByRole('button',{name:new RegExp(`^${cell}:`)}).click();
  await board.getByRole('option').first().click();
}

/** Mark a person as the given type (a pressed toggle in the person's group). */
export async function pickPerson(board:Locator,name:string,label:string) {
  await board.getByRole('group',{name:`${name}, type`}).getByRole('button',{name:label,exact:true}).click();
}
