import type { AppContext, D1Value } from '../../_shared/db';
import { error, json, readJson } from '../../_shared/http';
import { optionalString, slugify } from '../../_shared/validation';

import { activeSql, requestDay } from '../../_shared/planner';

type SectionInput = {
  is_vault?: boolean;
  requestKey?: string;
  name?: string;
  color?: string;
  icon?: string | null;
  description?: string | null;
  sort_order?: number;
  pinned?: boolean | number;
  hidden?: boolean | number;
  archived?: boolean | number;
};

export async function onRequestGet(context: AppContext) {
  const day = requestDay(context.request);
  if (!day) return error('Invalid time zone');
  const { results } = await context.env.DB.prepare(
    `SELECT
       sections.id,sections.name,sections.slug,sections.color,sections.icon,sections.description,sections.is_vault,
       sections.sort_order,sections.pinned,sections.hidden,sections.archived,sections.created_at,sections.updated_at,
       COUNT(CASE WHEN ${activeSql} THEN 1 END) AS pending_count,
       COUNT(CASE WHEN tasks.kind IN ('note','review') AND tasks.deleted=0 THEN 1 END) AS note_count
     FROM sections
     LEFT JOIN tasks ON tasks.section_id = sections.id
     GROUP BY sections.id
     ORDER BY sections.pinned DESC, sections.sort_order ASC, sections.name ASC`,
  )
    .bind(day.today)
    .all();

  return json(results);
}

export async function onRequestPost(context: AppContext) {
  const body = await readJson<SectionInput>(context.request);
  const key = optionalString(body.requestKey);
  if (key === undefined) return error('Invalid request key');
  const replay = () =>
    context.env.DB.prepare('SELECT id,name FROM sections WHERE create_key=?')
      .bind(key)
      .first<{ id: number; name: string }>();
  if (key) {
    const existing = await replay();
    if (existing) return json(existing);
  }
  const name = optionalString(body.name);

  if (!name) {
    return error('Section name is required');
  }

  const color = optionalString(body.color) ?? '#38BDF8';
  const icon = optionalString(body.icon);
  const description = optionalString(body.description);
  if (icon === undefined || description === undefined) return error('Invalid section details');
  const slug = slugify(name);

  if (!slug) {
    return error('Section name must include letters or numbers');
  }

  const values: D1Value[] = [
    name,
    slug,
    color,
    icon,
    description,
    body.is_vault ? 1 : 0,
    key,
    typeof body.sort_order === 'number' && Number.isSafeInteger(body.sort_order) ? body.sort_order : 0,
    body.pinned ? 1 : 0,
    body.hidden ? 1 : 0,
    body.archived ? 1 : 0,
  ];
  const result = await context.env.DB.prepare(
    `INSERT INTO sections (name, slug, color, icon, description, is_vault, create_key, sort_order, pinned, hidden, archived)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id,name`,
  )
    .bind(...values)
    .first<{ id: number }>();
  if (!result) {
    const existing = key && (await replay());
    return existing ? json(existing) : error('A section with this name already exists', 409);
  }
  return json(result, { status: 201 });
}
