// SPDX-License-Identifier: MIT

export function defineAuruneMod(def) {
  return def;
}

export const ui = {
  card: (props, children = []) => ({ type: 'card', ...props, children }),
  stack: (props, children = []) => ({ type: 'stack', ...props, children }),
  row: (children = [], gap = 8) => ({
    type: 'stack',
    direction: 'horizontal',
    gap,
    align: 'center',
    wrap: true,
    children,
  }),
  grid: (columns = 2, children = [], gap = 8) => ({ type: 'grid', columns, gap, children }),
  text: (value, variant = 'body') => ({ type: 'text', value: String(value ?? ''), variant }),
  badge: (label, tone = 'accent') => ({ type: 'badge', label: String(label ?? ''), tone }),
  stat: (label, value, hint) => ({ type: 'stat', label: String(label ?? ''), value: String(value ?? ''), hint }),
  button: (label, actionId, opts = {}) => ({ type: 'button', label: String(label), actionId: String(actionId), ...opts }),
  toggle: (label, checked, actionId, description) => ({
    type: 'toggle',
    label: String(label),
    checked: Boolean(checked),
    actionId: String(actionId),
    description,
  }),
  slider: (label, value, min, max, actionId, opts = {}) => ({
    type: 'slider',
    label: String(label),
    value: Number(value) || 0,
    min: Number(min) || 0,
    max: Number(max) || 100,
    actionId: String(actionId),
    ...opts,
  }),
  select: (label, value, options, actionId) => ({
    type: 'select',
    label: String(label),
    value: String(value),
    options: options || [],
    actionId: String(actionId),
  }),
  input: (value, actionId, opts = {}) => ({ type: 'input', value: String(value ?? ''), actionId: String(actionId), ...opts }),
  progress: (value, max = 100, label) => ({ type: 'progress', value: Number(value) || 0, max: Number(max) || 100, label }),
  list: (items = [], emptyText) => ({ type: 'list', items, emptyText }),
  image: (src, opts = {}) => ({ type: 'image', src: String(src ?? ''), ...opts }),
  link: (label, url, variant = 'accent') => ({ type: 'link', label: String(label ?? ''), url: String(url ?? ''), variant }),
  tabs: (tabs = [], activeId, actionId) => ({
    type: 'tabs',
    tabs,
    activeId: String(activeId ?? ''),
    actionId: String(actionId ?? ''),
  }),
  divider: () => ({ type: 'divider' }),
  canvas2d: (height, commands = [], width) => ({ type: 'canvas_2d', height: Number(height) || 100, width, commands }),
};
