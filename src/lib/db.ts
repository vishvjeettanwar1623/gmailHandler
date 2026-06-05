// db.ts
// Frontend wrapper for Tauri SQL plugin calls.

export async function queryEmailsDb(query: string, params: unknown[] = []): Promise<unknown[]> {
  // Stub: Will perform SQL query through Tauri SQL plugin
  console.log('queryEmailsDb stub called', query, params);
  return [];
}
