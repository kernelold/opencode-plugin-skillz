import type { MethodOutput } from '../rpc.js';
import { isExcluded } from '../exclude.js';

export const tabs = ['Skills', 'Sources', 'Errors'] as const;
export type Tab = typeof tabs[number];
export type Source = MethodOutput<'listSources'>[number];
export type Available = MethodOutput<'listAvailable'>[number];
export type Installed = MethodOutput<'listInstalled'>[number];
export type Update = MethodOutput<'checkUpdates'>[number];
export interface Snapshot {
  sources: Source[];
  available: Available[];
  installed: Installed[];
  errors: MethodOutput<'listErrors'>;
  updates: Update[];
  checkedAt?: string | null;
  checking?: boolean;
  checkFailed?: boolean;
}
export const UPDATE_STALE_MS = 10 * 60 * 1000;
export function updateStatusStale(checkedAt?: string | null, now = Date.now()): boolean {
  const checked = checkedAt ? Date.parse(checkedAt) : NaN;
  return !Number.isFinite(checked) || now - checked >= UPDATE_STALE_MS;
}
export function checkedHint(checkedAt?: string | null, now = Date.now()): string {
  if (!checkedAt || !Number.isFinite(Date.parse(checkedAt))) return 'never checked';
  const minutes = Math.max(0, Math.floor((now - Date.parse(checkedAt)) / 60000));
  return minutes < 1 ? 'checked just now' : minutes < 60 ? `checked ${minutes}m ago`
    : minutes < 1440 ? `checked ${Math.floor(minutes / 60)}h ago` : `checked ${Math.floor(minutes / 1440)}d ago`;
}
export interface Row { title: string; value: string; description?: string; footer?: string; category?: string; searchText?: string; badges?: string[] }
export type Tone = 'base' | 'muted' | 'success' | 'warning' | 'error' | 'info';
export interface Confirmation { title: string; message: string; yes: string; tone: Tone }
export interface RemovalChoice { title: string; message: string; count: number }
export interface DisableChoice { title: string; message: string; count: number }
export interface InstallPreview extends Confirmation { entry: Available }
export interface ChecklistRow { title: string; ids: string[]; category?: string; state: 'all' | 'some' | 'none'; header: boolean; expanded?: boolean }
export class InstallChecklist {
  readonly skills: NonNullable<Available['skillChoices']>;
  readonly selected: Set<string>;
  private readonly expanded = new Set<string>();
  private readonly exclude: string[];
  constructor(entry: Available) {
    this.skills = entry.skillChoices ?? (entry.skills ?? []).map(id => ({ id, name: id, excluded: isExcluded({ id, name: id }, entry.options.exclude) }));
    this.selected = new Set(this.skills.filter(s => !s.excluded).map(s => s.id));
    this.exclude = entry.options.exclude ?? [];
    const categories = new Set(this.skills.map(s => s.category).filter((s): s is string => !!s));
    if (categories.size === 1 && this.skills.length <= 8) for (const category of categories) this.expanded.add(category);
  }
  rows(): ChecklistRow[] {
    const categories = [...new Set(this.skills.map(s => s.category).filter((s): s is string => !!s))].sort();
    const state = (ids: string[]) => ids.every(id => this.selected.has(id)) ? 'all' : ids.some(id => this.selected.has(id)) ? 'some' : 'none';
    const skillRow = (s: typeof this.skills[number]): ChecklistRow => ({ title: s.id, ids: [s.id], category: s.category, state: state([s.id]), header: false });
    return [...this.skills.filter(s => !s.category).map(skillRow), ...categories.flatMap(category => {
      const skills = this.skills.filter(s => s.category === category); const ids = skills.map(s => s.id);
      return [{ title: category, ids, category, state: state(ids), header: true, expanded: this.expanded.has(category) } as ChecklistRow,
        ...(this.expanded.has(category) ? skills.map(skillRow) : [])];
    })];
  }
  setExpanded(category: string, expanded: boolean): void { if (expanded) this.expanded.add(category); else this.expanded.delete(category); }
  expandAll(expanded: boolean): void { for (const s of this.skills) if (s.category) this.setExpanded(s.category, expanded); }
  toggle(row: ChecklistRow): void {
    const remove = row.ids.every(id => this.selected.has(id));
    for (const id of row.ids) { if (remove) this.selected.delete(id); else this.selected.add(id); }
  }
  selectAll(selected: boolean): void { this.selected.clear(); if (selected) for (const s of this.skills) this.selected.add(s.id); }
  exclusions(): string[] {
    const groups = [...new Set(this.skills.map(s => s.category).filter((s): s is string => !!s))];
    const excludedGroups = groups.filter(category => this.skills.filter(s => s.category === category || s.category?.startsWith(`${category}/`)).every(s => !this.selected.has(s.id)));
    const patterns = this.exclude.filter(entry => !this.skills.some(s => this.selected.has(s.id) && isExcluded(s, [entry])));
    for (const category of excludedGroups) if (!excludedGroups.some(parent => category.startsWith(`${parent}/`))) patterns.push(`${category}/`);
    return [...new Set([...patterns, ...this.skills.filter(s => !this.selected.has(s.id) && !isExcluded(s, patterns)).map(s => s.id)])];
  }
}
// Presentation only: provenance is already persisted as parentId. No trust flag,
// execution permission or new trust-management state is introduced.
export function sourceTrust(source: Source, sources: readonly Source[] = []): { label: string; tone: Tone } {
  // Compare raw source identity (including type/pins), never sanitized display
  // text: two distinct locations must not acquire trust by rendering alike.
  const identity = (s: Source) => JSON.stringify(Object.entries(s.source).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)));
  const explicitlyAdded = !source.parentId || sources.some(s => !s.parentId && identity(s) === identity(source));
  if (explicitlyAdded) return { label: 'Trusted — you added this source', tone: 'success' };
  const parent = sources.find(s => s.id === source.parentId);
  return { label: `Not added by you — from marketplace ${parent ? sourceName(parent) : text(source.parentId!)}`, tone: 'warning' };
}
export function installConfirmation(entry: Available, sources: readonly Source[]): Confirmation {
  return { title: `Install skill? · ${sourceName(entry)}`, yes: 'Yes, install', tone: 'success',
    message: [ `Source: ${sourceLocation(entry)}`, sourceTrust(entry, sources).label,
      `Skills: ${entry.skills?.map(text).join(', ') || 'none found'} (${entry.skills?.length ?? 0})`,
      `Version: ${version(entry.version)}    Licence: ${text(entry.license ?? 'not declared')}`,
      ...(entry.description ? [text(entry.description)] : []), 'Nothing is executed during install.' ].join('\n') };
}
export function actionTone(title: string): Tone {
  if (/^Remove source only/.test(title) || /pause updates/i.test(title) || /resume updates/i.test(title)) return 'warning';
  if (/^(No(?:$|,)|Remove|Disable)/i.test(title)) return 'error';
  if (/^(Yes|Enable|Install|Inspect \/ install|Add|Marketplace|Direct source)/i.test(title)) return 'success';
  if (/^(Update|Refresh|Clear)/i.test(title)) return 'warning';
  return 'info';
}
export function badgeTone(badge: string): Tone {
  if (badge === 'updates paused') return 'info';
  if (/check failed|checking/.test(badge)) return 'muted';
  if (/^(enabled|up to date)$/.test(badge)) return 'success';
  if (/^(disabled)$/.test(badge)) return 'error';
  if (/update available|failed|override|abandoned/.test(badge)) return 'warning';
  return 'muted';
}
export function nextTab(tab: Tab, direction: number): Tab {
  return tabs[(tabs.indexOf(tab) + direction % tabs.length + tabs.length) % tabs.length];
}
export interface TabCounts { Skills?: number; Sources?: number; Errors?: number; updates?: number }
export function tabStrip(tab: Tab, columns = Infinity, counts: TabCounts = {}): string {
  const label = (t: Tab) => counts[t] ? `${t} ${counts[t]}` : t;
  const labels = tabs.map(t => t === tab ? `[${label(t)}]` : label(t));
  const full = labels.join(' · ');
  if (full.length <= columns) return full;
  let start = tabs.indexOf(tab), end = start + 1;
  const window = () => `${start ? '‹ · ' : ''}${labels.slice(start, end).join(' · ')}${end < tabs.length ? ' · ›' : ''}`;
  // Keep the active label intact and show neighbours only when they fit.
  while (start > 0 || end < tabs.length) {
    if (start > 0) { start--; if (window().length <= columns) continue; start++; }
    if (end < tabs.length) { end++; if (window().length <= columns) continue; end--; }
    break;
  }
  if (window().length <= columns) return window();
  const activeLabel = label(tab);
  const active = `[${activeLabel}]`;
  const width = Math.max(0, Math.floor(columns));
  return active.length <= width ? active : width >= 3 ? `[${activeLabel.slice(0, width - 3)}…]` : active.slice(0, width);
}
// Styled-segment form of tabStrip: joining the chunk texts reproduces the
// plain tabStrip string exactly, while letting the renderer tone the active
// tab, counts, the error count and the pending-updates marker separately.
export interface TabChunk { text: string; tab?: Tab; active?: boolean; kind: 'name' | 'count' | 'updates' | 'sep' | 'arrow' }
export function tabStripChunks(tab: Tab, columns = Infinity, counts: TabCounts = {}): TabChunk[] {
  const plain = (t: Tab) => `${counts[t] ? `${t} ${counts[t]}` : t}${t === 'Skills' && counts.updates ? ` ↑${counts.updates}` : ''}`;
  const labels = tabs.map(t => t === tab ? `[${plain(t)}]` : plain(t));
  let start = 0, end = tabs.length;
  if (labels.join(' · ').length > columns) {
    start = tabs.indexOf(tab); end = start + 1;
    const windowText = () => `${start ? '‹ · ' : ''}${labels.slice(start, end).join(' · ')}${end < tabs.length ? ' · ›' : ''}`;
    while (start > 0 || end < tabs.length) {
      if (start > 0) { start--; if (windowText().length <= columns) continue; start++; }
      if (end < tabs.length) { end++; if (windowText().length <= columns) continue; end--; }
      break;
    }
    if (windowText().length > columns) {
      const activeLabel = plain(tab);
      const active = `[${activeLabel}]`;
      const width = Math.max(0, Math.floor(columns));
      const text = active.length <= width ? active : width >= 3 ? `[${activeLabel.slice(0, width - 3)}…]` : active.slice(0, width);
      return [{ text, tab, active: true, kind: 'name' }];
    }
  }
  const chunks: TabChunk[] = [];
  if (start) chunks.push({ text: '‹', kind: 'arrow' }, { text: ' · ', kind: 'sep' });
  for (let i = start; i < end; i++) {
    if (i > start) chunks.push({ text: ' · ', kind: 'sep' });
    const t = tabs[i], isActive = t === tab;
    chunks.push({ text: isActive ? `[${t}` : t, tab: t, active: isActive, kind: 'name' });
    if (counts[t]) chunks.push({ text: ` ${counts[t]}${isActive ? ']' : ''}`, tab: t, active: isActive, kind: 'count' });
    else if (isActive) chunks.push({ text: ']', tab: t, active: true, kind: 'count' });
    if (t === 'Skills' && counts.updates) chunks.push({ text: ` ↑${counts.updates}`, tab: t, active: isActive, kind: 'updates' });
  }
  if (end < tabs.length) chunks.push({ text: ' · ', kind: 'sep' }, { text: '›', kind: 'arrow' });
  return chunks;
}
// Render terminal control characters as spaces; upstream metadata is untrusted.
export function text(value: string): string { return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' '); }
export function sourceLocation(record: Source): string {
  const s = record.source;
  if (s.type === 'local') return text(s.path);
  return text(s.url + (s.type === 'git' ? `${s.sha || s.ref ? `#${s.sha ?? s.ref}` : ''}${s.subpath ? ` (${s.subpath})` : ''}` : ''));
}
export function sourceName(record: Source): string {
  if (record.name) return text(record.name);
  const s = record.source;
  let location = s.type === 'local' ? s.path : s.url;
  try { const url = new URL(location); location = url.pathname.replace(/\/$/, '') || url.hostname; } catch { /* Local or SCP-style path. */ }
  return text(location.replace(/\/$/, '').split(/[/\\]/).at(-1) || location);
}
export function version(value?: string): string { return value ? text(value) : 'unknown'; }
// Content hashes are useful provenance but dominate a one-line row. Keep the
// full value in details; show a stable prefix in lists.
export function shortVersion(value?: string): string {
  const full = version(value);
  return /^[0-9a-f]{16,}$/i.test(full) ? `${full.slice(0, 8)}…` : full;
}
// Source IDs with a known available update that can actually be applied:
// installed, not abandoned (abandoned entries have no upstream to update from).
export function availableUpdates(state: Snapshot): string[] {
  const installed = new Map(state.installed.map(item => [item.sourceId, item]));
  const ids: string[] = [];
  for (const update of state.updates) {
    const item = installed.get(update.sourceId);
    if (update.updateAvailable && item && !item.abandoned && !item.updatesPaused && !ids.includes(update.sourceId)) ids.push(update.sourceId);
  }
  return ids;
}
export function badges(installed: Installed, update?: Update): string[] {
  return [installed.enabled ? 'enabled' : 'disabled',
    ...(installed.abandoned ? ['abandoned'] : installed.updatesPaused ? ['updates paused'] : update?.issues.length ? ['update check failed'] : update?.updateAvailable ? ['update available'] : update ? ['up to date'] : ['update not checked']),
    ...(installed.overrides.length ? ['overrides'] : [])];
}
export function filterRows<T extends Row>(query: string, rows: readonly T[]): T[] {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return rows.filter(r => terms.every(t => `${r.title} ${r.description ?? ''} ${r.footer ?? ''} ${r.category ?? ''} ${r.searchText ?? ''} ${r.badges?.join(' ') ?? ''}`.toLowerCase().includes(t)));
}
export function entryDetails(entry: Available): string {
  return [`Source: ${sourceLocation(entry)}`, `Skills: ${entry.skills?.map(text).join(', ') || 'none found'}`,
    ...(entry.options.exclude?.length ? [`Excluded: ${entry.options.exclude.map(text).join(', ')}`] : []),
    `Version: ${version(entry.version)}`, `Licence: ${text(entry.license ?? 'not declared')}`,
    ...(entry.description ? [text(entry.description)] : [])].join('\n');
}
export function installedDetails(item: Installed, source?: Source, update?: Update): string {
  source ??= item.formerSource ?? item.upstream;
  return [source ? `Source: ${sourceLocation(source)}` : `Source ID: ${text(item.sourceId)}`,
    `Version: ${version(item.version)}`, `Status: ${badges(item, update).join(' · ')}`, ...(item.abandoned ? ['source removed · no updates; re-add the same source to re-adopt'] : []), ...(item.updatesPaused ? ['Updates paused · skills stay active; this source is excluded from update checks and automatic updates.'] : []), `Scope: ${item.scope}`,
    'Skills:', ...item.skills.map(s => `  ${text(s.id)}${item.disabledSkills?.includes(s.id) ? ' [disabled]' : ''} — ${text(s.description)}`),
    ...item.overrides.map(origin => text(origin)),
    ...(update?.updateAvailable ? [`Available version: ${version(update.availableVersion)}`] : []),
    ...(update?.issues.map(i => text(i.message)) ?? [])].join('\n');
}
export function skillValue(sourceId: string, skillId: string): string { return JSON.stringify([sourceId, skillId]); }
export function defaultTab(state: Snapshot): Tab { return rowsFor('Skills', state).length ? 'Skills' : 'Sources'; }
export function emptyHint(tab: Tab): string {
  return tab === 'Skills' ? 'No installed skills. Add a source in Sources, then install skills from its entries.'
    : tab === 'Sources' ? 'No sources yet. Add a marketplace or direct source with Ctrl+A.' : 'No errors — refresh and update problems are logged here.';
}
export function skillBadges(item: Installed, skillId: string, update?: Update): string[] {
  return [item.enabled && !item.disabledSkills?.includes(skillId) ? 'enabled' : 'disabled',
    ...(!item.enabled ? ['source disabled'] : []), ...badges(item, update).slice(1)];
}
export function skillDetails(item: Installed, skill: Installed['skills'][number], source?: Source, update?: Update): string {
  source ??= item.formerSource ?? item.upstream;
  return [`Skill: ${text(skill.name || skill.id)} (${text(skill.id)})`, text(skill.description),
    ...(skill.category ? [`Category: ${text(skill.category)}`] : []), `Path: ${text(skill.skillFile)}`,
    `Entry: ${text(item.sourceId)}`, ...(source ? [`Source: ${sourceName(source)}`, sourceLocation(source)] : []),
    `Status: ${skillBadges(item, skill.id, update).join(' · ')}`, `Version: ${version(item.version)}`,
    ...(!item.enabled ? ['Source disabled: enabling this skill alone does not enable the source.'] : []),
    ...(item.abandoned ? ['Source removed · no updates; re-add the same source to re-adopt.'] : []),
    ...(update?.updateAvailable && !item.abandoned ? [`Available version: ${version(update.availableVersion)}`] : [])].join('\n');
}
// Origins are selectable rows too; prefix their values so the controller can
// tell "manage this source" from "install/open this entry".
const ORIGIN = '\u0000origin:';
export function originValue(sourceId: string): string { return `${ORIGIN}${sourceId}`; }
export function originId(value: string): string | undefined { return value.startsWith(ORIGIN) ? value.slice(ORIGIN.length) : undefined; }
export function isMarketplace(record: Source): boolean { return !!record.catalog || record.source.type === 'marketplace-url' || !!record.parentId; }
export function entriesFor(originIdValue: string, state: Snapshot): string[] {
  const ids = new Set<string>();
  for (const entry of state.available) if (entry.parentId === originIdValue) ids.add(entry.id);
  for (const source of state.sources) if (source.parentId === originIdValue) ids.add(source.id);
  for (const item of state.installed) if ((state.sources.find(s => s.id === item.sourceId) ?? item.formerSource)?.parentId === originIdValue) ids.add(item.sourceId);
  return [...ids];
}
export function rowsFor(tab: Tab, state: Snapshot, opts?: { collapsed?: ReadonlySet<string> }): Row[] {
  switch (tab) {
    case 'Skills': return state.installed.flatMap(item => {
      const source = state.sources.find(s => s.id === item.sourceId) ?? item.formerSource ?? item.upstream;
      const update = state.updates.find(u => u.sourceId === item.sourceId);
      return item.skills.filter(skill => !item.excludedSkills?.includes(skill.id)).map(skill => ({
        title: text(skill.name || skill.id), value: skillValue(item.sourceId, skill.id),
        description: skill.description ? text(skill.description).split(/(?<=[.!?])\s/)[0].slice(0, 160) : undefined,
        badges: skillBadges(item, skill.id, update),
        footer: `${source ? sourceName(source) : text(item.sourceId)} · ${text(item.sourceId)}${skill.category ? ` · ${text(skill.category)}` : ''}`,
        searchText: skillDetails(item, skill, source, update),
      }));
    }).sort((a, b) => a.title.localeCompare(b.title) || a.value.localeCompare(b.value));
    case 'Sources': return sourceRows(state, opts?.collapsed);
    case 'Errors': return [...state.errors].reverse().map(e => ({ title: `[${text(e.code)}] ${text(e.message)}`, value: e.id,
      description: text(e.created), footer: [e.sourceId, e.entry, e.path].filter(Boolean).map(s => text(s!)).join(' · ') }));
  }
}
function sourceRows(state: Snapshot, collapsed?: ReadonlySet<string>): Row[] {
  const installed = new Map(state.installed.map(item => [item.sourceId, item]));
  const available = new Map(state.available.map(entry => [entry.id, entry]));
  const records = new Map(state.sources.map(source => [source.id, source]));
  const updates = new Map(state.updates.map(update => [update.sourceId, update]));
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  const originRecords = state.sources.filter(source => !source.parentId)
    .sort((a, b) => Number(isMarketplace(b)) - Number(isMarketplace(a)) || natural(sourceName(a), sourceName(b)));
  const claimed = new Set<string>();
  for (const source of originRecords) claimed.add(source.id);
  // Only children whose origin still exists have a visible parent row. A child
  // record left behind by a deleted marketplace becomes a detached entry.
  for (const source of state.sources) if (source.parentId && claimed.has(source.parentId)) claimed.add(source.id);
  const entryRow = (id: string, indent = '  '): Row => {
    const entry = available.get(id), item = installed.get(id), record = records.get(id);
    const identity = entry ?? record ?? item?.upstream ?? item?.formerSource;
    const name = identity ? sourceName(identity) : text(id);
    const update = updates.get(id);
    const skillIds = entry?.skills ?? item?.skills.map(skill => skill.id) ?? [];
    const status = item ? badges(item, update) : ['not installed'];
    const where = item?.abandoned ? ' · source removed' : '';
    const meta = `${skillIds.length} ${skillIds.length === 1 ? 'skill' : 'skills'} · ${shortVersion(entry?.version ?? item?.version)}${entry?.license ? ` · ${text(entry.license)}` : ''}${where}`;
    return { title: `${indent}${name}`, value: id, badges: status,
      description: entry?.description ? text(entry.description) : item?.skills.length ? item.skills.map(skill => text(skill.id)).join(', ') : undefined,
      footer: meta,
      searchText: `${identity ? sourceLocation(identity) : ''} ${item ? installedDetails(item, records.get(id) ?? item.formerSource, update) : entry ? entryDetails(entry) : ''} ${skillIds.map(text).join(' ')} ${status.join(' ')}` };
  };
  const rows: Row[] = [];
  for (const origin of originRecords) {
    const trust = sourceTrust(origin, state.sources);
    const auth = origin.options.auth ? ` · Auth env: ${text(origin.options.auth.authEnv)}` : '';
    if (!isMarketplace(origin)) {
      const item = installed.get(origin.id), entry = available.get(origin.id);
      const status = item ? badges(item, updates.get(origin.id)) : ['not installed'];
      const skills = entry?.skills ?? item?.skills.map(skill => skill.id) ?? [];
      rows.push({ title: sourceName(origin), value: originValue(origin.id), badges: status, category: 'Direct source',
        description: `${sourceLocation(origin)} · ${trust.label}${auth}`,
        footer: `${skills.length} ${skills.length === 1 ? 'skill' : 'skills'} · ${shortVersion(entry?.version ?? item?.version)}`,
        searchText: `${sourceLocation(origin)} ${trust.label} ${item ? installedDetails(item, origin, updates.get(origin.id)) : entry ? entryDetails(entry) : ''} ${skills.map(text).join(' ')} ${status.join(' ')}` });
      continue;
    }
    const ids = entriesFor(origin.id, state).sort((a, b) => {
      const name = (id: string) => records.get(id) ?? available.get(id) ?? installed.get(id)?.upstream ?? installed.get(id)?.formerSource;
      return natural(sourceName(name(a) ?? ({ name: a } as Source)), sourceName(name(b) ?? ({ name: b } as Source)));
    });
    const installedCount = ids.filter(id => installed.has(id)).length;
    const updateCount = ids.filter(id => !installed.get(id)?.updatesPaused && updates.get(id)?.updateAvailable).length;
    const summary = `${ids.length} ${ids.length === 1 ? 'entry' : 'entries'}${installedCount ? ` · ${installedCount} installed` : ''}${updateCount ? ` · ${updateCount} update${updateCount === 1 ? '' : 's'}` : ''}${ids.length ? '' : ' · refresh to fetch'}`;
    const isCollapsed = collapsed?.has(origin.id) ?? false;
    const allChildren = ids.map(id => entryRow(id));
    const children = isCollapsed ? [] : allChildren;
    rows.push({ title: `${isCollapsed ? '▸ ' : '▾ '}${sourceName(origin)}`, value: originValue(origin.id), category: 'Marketplace',
      description: `${sourceLocation(origin)} · ${trust.label}${auth}`,
      footer: summary,
      searchText: `${sourceName(origin)} ${sourceLocation(origin)} ${trust.label} ${allChildren.map(row => `${row.title} ${row.description ?? ''} ${row.footer ?? ''} ${row.searchText ?? ''}`).join(' ')}` });
    rows.push(...children);
  }
  for (const item of state.installed) {
    if (claimed.has(item.sourceId)) continue;
    const record = records.get(item.sourceId) ?? item.formerSource ?? item.upstream;
    rows.push({ title: record ? sourceName(record) : text(item.sourceId), value: item.sourceId, badges: badges(item, updates.get(item.sourceId)), category: 'Detached installed entry',
      description: item.skills.map(skill => text(skill.id)).join(', '),
      footer: `source removed`,
      searchText: installedDetails(item, records.get(item.sourceId) ?? item.formerSource, updates.get(item.sourceId)) });
  }
  return rows;
}
