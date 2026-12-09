import { isDeepStrictEqual } from 'node:util';
import { HttpsError } from 'firebase-functions/v2/https';
import { DEFAULT_ACCOUNTS, DEFAULT_CATEGORIES } from './settingsDefaults';

export type DefinitionField = 'accounts' | 'categories' | 'macroCategories' | 'applePayCardMappings';
export type SettingsChange =
  | { action: 'set'; field: string; value: unknown }
  | { action: 'reminder'; field: string; value: boolean }
  | { action: 'add' | 'addIfMissing' | 'edit'; field: DefinitionField; id: string; values: Record<string, unknown>; unset?: string[] }
  | { action: 'remove' | 'archive' | 'unarchive'; field: DefinitionField; id: string }
  | { action: 'order'; field: DefinitionField; ids: string[] };

type Data = Record<string, unknown>;
type Validator = (v: unknown) => boolean;
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
const text = (max: number): Validator => v => typeof v === 'string' && v.length <= max;
const requiredText = (max: number): Validator => v => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const bool: Validator = v => typeof v === 'boolean';
const amount: Validator = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e12;
const nonnegative: Validator = v => amount(v) && (v as number) >= 0;
const date: Validator = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const oneOf = (...values: string[]): Validator => v => typeof v === 'string' && values.includes(v);
const key = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256
  && !['__proto__', 'constructor', 'prototype'].includes(v);
const docId = (v: unknown): boolean => key(v) && !v.includes('/') && v !== '.' && v !== '..' && !/^__.*__$/.test(v);
const invalid = (message = 'Modifica alle impostazioni non valida.'): never => { throw new HttpsError('invalid-argument', message); };
const conflict = (message = 'Le impostazioni sono cambiate. Riapri la modifica e riprova.'): never => { throw new HttpsError('aborted', message); };

const reminderKeys = ['logExpenses', 'recurring', 'monthly', 'upcomingPayments', 'inactivityReminder', 'encouragement'];
const validReminders: Validator = value => object(value)
  && Object.entries(value).every(([key, enabled]) => reminderKeys.includes(key) && bool(enabled));

export const preferences: Record<string, Validator> = {
  theme: oneOf('system', 'dark', 'light'),
  insightDepth: oneOf('minimal', 'medium', 'advanced'),
  includeInvestments: bool,
  enableInvestments: bool,
  enableBudget: bool,
  aiEnabled: bool,
  aiCoachWidgetEnabled: bool,
  cashReserve: nonnegative,
  homeOrder: v => Array.isArray(v) && v.length <= 20 && v.every(key) && new Set(v).size === v.length,
};

const appearance = { label: requiredText(240), icon: text(128), color: requiredText(80) };
const kinds = oneOf('expense', 'income', 'investment', 'transfer', 'refund');
const isIntegerBetween = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const cardPolicies: Validator = v => Array.isArray(v) && v.length <= 240
  && v.every(p => object(p) && Object.keys(p).every(k => ['fromMonth', 'enabled', 'paymentDay', 'paymentAccountId'].includes(k))
    && typeof p.fromMonth === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p.fromMonth)
    && bool(p.enabled) && isIntegerBetween(p.paymentDay, 1, 31)
    && (docId(p.paymentAccountId) || (p.enabled === false && p.paymentAccountId === '')));

const schemas: Record<DefinitionField, { id: string; max: number; required: string[]; props: Record<string, Validator> }> = {
  accounts: { id: 'id', max: 200, required: Object.keys(appearance),
    props: { ...appearance, initialBalance: amount, isInvestment: bool, excludeFromNetWorth: bool, creditCardPolicies: cardPolicies } },
  categories: { id: 'id', max: 500, required: [...Object.keys(appearance), 'kind'],
    props: { ...appearance, kind: kinds, macroCategoryId: key, macroCategory: text(240), initialBalance: amount,
      fundType: oneOf('pension', 'bond', 'equity'), tfrAmount: amount, subscriptionDate: date, financedAmount: amount } },
  macroCategories: { id: 'id', max: 500, required: Object.keys(appearance),
    props: { ...appearance, kind: oneOf('expense', 'investment') } },
  applePayCardMappings: { id: 'cardKey', max: 50, required: ['cardLabel', 'accountId'],
    props: { cardLabel: text(240), accountId: docId } },
};

export function revisionOf(data: Data): number {
  const value = data.settingsRevision;
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) {
    throw new HttpsError('failed-precondition', 'Revisione impostazioni non valida.');
  }
  return value;
}

export const newSettings = { accounts: DEFAULT_ACCOUNTS, categories: DEFAULT_CATEGORIES, theme: 'system' };

function definitions(data: Data, field: DefinitionField): Data[] {
  if (Array.isArray(data[field])) return data[field] as Data[];
  if (data[field] !== undefined) throw new HttpsError('failed-precondition', 'Configurazione precedente da verificare.');
  if (field === 'accounts') return DEFAULT_ACCOUNTS;
  if (field === 'categories') return DEFAULT_CATEGORIES;
  if (field === 'applePayCardMappings') return [];
  const macros = new Map<string, Data>();
  for (const category of definitions(data, 'categories')) {
    if (category?.kind !== 'expense' || typeof category.macroCategory !== 'string') continue;
    const label = category.macroCategory.trim().replace(/\s+/g, ' ').slice(0, 80);
    const id = 'legacy:' + label.toLocaleLowerCase('it-IT');
    if (label && !macros.has(id)) macros.set(id, { id, label, icon: '🏷️', color: category.color });
  }
  return [...macros.values()];
}

export function changeSettings(current: Data, input: unknown): Data {
  if (!Array.isArray(input) || !input.length || input.length > 20) return invalid();
  const patch: Data = {};
  for (const op of input) {
    if (!object(op) || typeof op.field !== 'string') return invalid();
    const { action, field } = op;
    if (action === 'reminder') {
      if (!reminderKeys.includes(field) || typeof op.value !== 'boolean') return invalid();
      const existing = patch.reminders ?? current.reminders ?? {};
      if (!object(existing)) return invalid();
      patch.reminders = { ...existing, [field]: op.value };
      continue;
    }
    if (action === 'set') {
      if (!own(preferences, field) || !preferences[field](op.value)) return invalid();
      patch[field] = op.value;
      continue;
    }
    if (!own(schemas, field)) return invalid();
    const collection = field as DefinitionField;
    const schema = schemas[collection];
    const rows = definitions({ ...current, ...patch }, collection);
    const ids = rows.map(row => row?.[schema.id]);
    if (ids.some(id => !key(id)) || new Set(ids).size !== ids.length) {
      throw new HttpsError('failed-precondition', 'La lista contiene identificativi precedenti non validi o duplicati.');
    }
    if (action === 'order') {
      if (!Array.isArray(op.ids) || op.ids.length !== rows.length || new Set(op.ids).size !== ids.length
        || op.ids.some(id => !ids.includes(id))) return conflict();
      patch[field] = op.ids.map(id => rows[ids.indexOf(id)]);
      continue;
    }
    const id = op.id;
    if (!key(id)) return invalid();
    const index = ids.indexOf(id);
    if (action === 'add' || action === 'addIfMissing' || action === 'edit') {
      if (action === 'addIfMissing' && collection !== 'applePayCardMappings') return invalid();
      if (action === 'addIfMissing' && index >= 0) continue;
      if ((action === 'edit') !== (index >= 0)) return conflict();
      if (action !== 'edit' && collection !== 'applePayCardMappings'
        && !docId(id) && !(collection === 'macroCategories' && id.startsWith('legacy:'))) return invalid();
      const values = op.values;
      const unset = op.unset ?? [];
      if (!object(values) || !Array.isArray(unset)
        || Object.entries(values).some(([k, v]) => !own(schema.props, k) || !schema.props[k](v))
        || unset.some(k => typeof k !== 'string' || !own(schema.props, k) || schema.required.includes(k))) return invalid();
      if (collection === 'applePayCardMappings' && own(values, 'accountId')
        && !definitions({ ...current, ...patch }, 'accounts').some(a => a.id === values.accountId && !a.archived)) {
        return invalid('Conto non disponibile.');
      }
      const row = { ...rows[index], ...values, [schema.id]: id };
      for (const field of unset) delete row[field];
      if (index >= 0 && isDeepStrictEqual(row, rows[index])) continue;
      if (index < 0 && schema.required.some(k => !own(row, k))) return invalid();
      if (index < 0 && rows.length >= schema.max) return invalid('Limite della lista raggiunto.');
      patch[field] = index < 0 ? [...rows, row] : rows.map((r, i) => i === index ? row : r);
    } else if (action === 'remove' || action === 'archive' || action === 'unarchive') {
      if (index < 0) return conflict();
      if (action === 'remove') {
        patch[field] = rows.filter((_, i) => i !== index);
      } else {
        if (collection !== 'accounts' && collection !== 'categories') return invalid();
        if (!!rows[index].archived === (action === 'archive')) continue;
        patch[field] = rows.map((r, i) => i === index ? { ...r, archived: action === 'archive' } : r);
      }
    } else return invalid();
  }
  // Creating an ID reference to a derived legacy macro materializes its definition only on that explicit edit.
  if (!own(current, 'macroCategories') && !own(patch, 'macroCategories')
    && input.some(op => op.field === 'categories' && op.values?.macroCategoryId !== undefined)) {
    patch.macroCategories = definitions(current, 'macroCategories');
  }
  return Object.fromEntries(Object.entries(patch).filter(([field, value]) => !isDeepStrictEqual(current[field], value)));
}

export const restoreFields = [...Object.keys(preferences), ...Object.keys(schemas), 'reminders'];

// Restoring definitions restores labels/appearance/assignments for entries
// still present, leaving balances, classification and card policies intact.
export function restoreSettingsPatch(current: Data, previous: Data, fields: unknown): Data {
  if (!Array.isArray(fields) || !fields.length || fields.length > restoreFields.length
    || new Set(fields).size !== fields.length || fields.some(k => !restoreFields.includes(k))) return invalid();
  const patch: Data = {};
  for (const field of fields as string[]) {
    const saved = previous[field];
    if (field === 'reminders') {
      if (saved !== undefined && !validReminders(saved)) return invalid();
      patch[field] = saved;
    } else if (own(preferences, field)) {
      if (saved !== undefined && !preferences[field](saved)) return invalid();
      patch[field] = saved;
    } else if (field === 'applePayCardMappings' || field === 'macroCategories') {
      if (saved === undefined) { patch[field] = undefined; continue; }
      if (!Array.isArray(saved)) return invalid();
      const schema = schemas[field];
      if (saved.length > schema.max) return invalid();
      const seen = new Set<string>();
      for (const row of saved) {
        if (!object(row)) return invalid();
        const id = row[schema.id];
        if (!key(id) || seen.has(id) || schema.required.some(k => !schema.props[k](row[k]))) return invalid();
        if (Object.entries(schema.props).some(([k, validate]) => own(row, k) && !validate(row[k]))) return invalid();
        if (field === 'applePayCardMappings' && !definitions(current, 'accounts').some(a => a.id === row.accountId && !a.archived)) {
          return invalid('Lo storico contiene un conto non più disponibile.');
        }
        seen.add(id);
      }
      patch[field] = saved;
    } else {
      const savedDefinitions = saved === undefined ? definitions(previous, field as DefinitionField) : saved;
      if (!Array.isArray(savedDefinitions)) return invalid();
      const allowed = field === 'accounts' ? Object.keys(appearance) : [...Object.keys(appearance), 'macroCategory', 'macroCategoryId'];
      const old = new Map(savedDefinitions.filter(object).map(row => [row.id, row]));
      const currentDefinitions = definitions(current, field as DefinitionField);
      const restoredDefinitions = currentDefinitions.map(row => {
        const version = old.get(row?.id);
        if (!version) return row;
        const restored = { ...row };
        for (const k of allowed) {
          // Existing settlement descriptions derive from the card label.
          if (field === 'accounts' && k === 'label' && Array.isArray(row.creditCardPolicies) && row.creditCardPolicies.length) continue;
          if (own(version, k)) {
            if (!(schemas[field as DefinitionField].props[k])(version[k])) return invalid();
            restored[k] = version[k];
          } else if (k === 'macroCategory' || k === 'macroCategoryId') delete restored[k];
        }
        return restored;
      });
      // Re-create removed ordinary definitions only when past values could
      // not introduce a balance, valuation, or credit-card policy.
      const ids = new Set(currentDefinitions.map(row => row?.id));
      const cardTargets = new Set(currentDefinitions.flatMap(row =>
        Array.isArray(row.creditCardPolicies) ? row.creditCardPolicies.map(policy => policy?.paymentAccountId) : []));
      const financial = ['initialBalance', 'isInvestment', 'excludeFromNetWorth', 'creditCardPolicies',
        'currentValue', 'lastValueUpdate', 'fundType', 'tfrAmount', 'subscriptionDate', 'financedAmount'];
      for (const row of old.values()) {
        if (ids.has(row.id) || cardTargets.has(row.id) || !docId(row.id) || row.kind === 'investment' || row.archived
          || financial.some(key => own(row, key))) continue;
        const schema = schemas[field as DefinitionField];
        const keys = field === 'categories' ? [...allowed, 'kind'] : allowed;
        if (schema.required.some(key => !schema.props[key](row[key]))) continue;
        restoredDefinitions.push({
          id: row.id,
          ...Object.fromEntries(keys.filter(key => own(row, key) && schema.props[key](row[key])).map(key => [key, row[key]])),
        });
      }
      if (restoredDefinitions.length > schemas[field as DefinitionField].max) return invalid('Limite della lista raggiunto.');
      patch[field] = restoredDefinitions;
    }
  }
  return Object.fromEntries(Object.entries(patch).filter(([field, value]) => !isDeepStrictEqual(current[field], value)));
}
