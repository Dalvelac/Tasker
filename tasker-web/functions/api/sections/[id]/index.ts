import type { AppContext, D1Value } from '../../../_shared/db';
import { error, getNumericParam, json, readJson } from '../../../_shared/http';
import { optionalInteger, optionalString, slugify } from '../../../_shared/validation';

type SectionInput = {
  name?: string;
  color?: string;
  icon?: string | null;
  description?: string | null;
  sort_order?: number;
  pinned?: boolean | number;
  hidden?: boolean | number;
  archived?: boolean | number;
};

export async function onRequestPatch(context: AppContext) {
  const id = getNumericParam(context.params, 'id');

  if (!id) {
    return error('Invalid section id');
  }

  const body = await readJson<SectionInput>(context.request);
  const updates: string[] = [];
  const values: D1Value[] = [];

  if (body.name !== undefined) {
    const name = optionalString(body.name);

    if (!name) {
      return error('Section name is required');
    }

    const slug = slugify(name);
    if (!slug) return error('Section name must include letters or numbers');
    updates.push('name = ?', 'slug = ?');
    values.push(name, slug);
  }

  if (body.color !== undefined) {
    const color = optionalString(body.color);

    if (!color) {
      return error('Section color is required');
    }

    updates.push('color = ?');
    values.push(color);
  }

  if (body.icon !== undefined) {
    updates.push('icon = ?');
    const value = optionalString(body.icon);
    if (value === undefined) return error('Invalid icon');
    values.push(value);
  }

  if (body.description !== undefined) {
    updates.push('description = ?');
    const value = optionalString(body.description);
    if (value === undefined) return error('Invalid description');
    values.push(value);
  }

  if (body.sort_order !== undefined) {
    const sortOrder = optionalInteger(body.sort_order);
    if (sortOrder === undefined || sortOrder === null) return error('Invalid sort order');
    updates.push('sort_order = ?');
    values.push(sortOrder);
  }

  if (body.pinned !== undefined) {
    if (typeof body.pinned !== 'boolean' && body.pinned !== 0 && body.pinned !== 1)
      return error('Invalid pinned flag');
    updates.push('pinned = ?');
    values.push(body.pinned ? 1 : 0);
  }

  if (body.hidden !== undefined) {
    if (typeof body.hidden !== 'boolean' && body.hidden !== 0 && body.hidden !== 1)
      return error('Invalid hidden flag');
    updates.push('hidden = ?');
    values.push(body.hidden ? 1 : 0);
  }

  if (body.archived !== undefined) {
    if (typeof body.archived !== 'boolean' && body.archived !== 0 && body.archived !== 1)
      return error('Invalid archived flag');
    updates.push('archived = ?');
    values.push(body.archived ? 1 : 0);
  }

  if (updates.length === 0) {
    return error('No section fields to update');
  }

  updates.push('updated_at = CURRENT_TIMESTAMP');
  values.push(id);

  try {
    const result = await context.env.DB.prepare(
    `UPDATE sections SET ${updates.join(', ')} WHERE id = ? RETURNING id`,
  )
    .bind(...values)
    .first();
    if (!result) return error('Section not found', 404);
  } catch (cause) {
    if (String(cause).includes('UNIQUE constraint')) return error('A section with this name already exists',409);
    throw cause;
  }

  return json({ ok: true });
}

export async function onRequestDelete(context: AppContext) {
  const id = getNumericParam(context.params, 'id');

  if (!id) {
    return error('Invalid section id');
  }

  const results = await context.env.DB.batch([
    context.env.DB.prepare(
      `UPDATE tasks
       SET section_id = NULL, revision=revision+1,change_token=NULL, updated_at = CURRENT_TIMESTAMP
       WHERE section_id = ?`,
    ).bind(id),
    context.env.DB.prepare('DELETE FROM sections WHERE id = ? RETURNING id').bind(id),
  ]);
  if (!results[1].results.length) return error('Section not found', 404);

  return json({ ok: true });
}
