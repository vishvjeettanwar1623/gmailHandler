import { invoke } from '@tauri-apps/api/core';

export interface Template {
  id: string;
  name: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

function mapPayload(p: Record<string, unknown>): Template {
  return {
    id: p.id as string,
    name: p.name as string,
    body: p.body as string,
    createdAt: p.created_at as number,
    updatedAt: p.updated_at as number,
  };
}

export async function getTemplates(): Promise<Template[]> {
  const payloads = await invoke<Record<string, unknown>[]>('get_templates');
  return payloads.map(mapPayload);
}

export async function createTemplate(name: string, body: string): Promise<Template> {
  const payload = await invoke<Record<string, unknown>>('create_template', { name, body });
  return mapPayload(payload);
}

export async function updateTemplate(id: string, name: string, body: string): Promise<void> {
  await invoke('update_template', { id, name, body });
}

export async function deleteTemplate(id: string): Promise<void> {
  await invoke('delete_template', { id });
}
