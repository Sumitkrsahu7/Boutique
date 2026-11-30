/** Escapes MSSQL LIKE wildcard characters (`[`, `%`, `_`). */
export function escapeSqlLike(term: string): string {
  return term.replace(/[\[%_]/g, (ch) => `[${ch}]`);
}
