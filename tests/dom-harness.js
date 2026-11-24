'use strict';
/* Zero-dependency minimal DOM harness for Node.js UI-flow tests.
   Implements only what VP Reader UI logic needs; it is NOT a spec-complete DOM. */

class MockEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = !!init.bubbles;
    this.cancelable = init.cancelable !== false;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this._stopped = false;
    Object.assign(this, init.detail !== undefined ? { detail: init.detail } : {});
    for (const k of Object.keys(init)) if (!(k in this)) this[k] = init[k];
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._stopped = true; }
}

class MockClassList {
  constructor(el) { this._el = el; this._set = new Set(); }
  add(...names) { names.forEach(n => this._set.add(n)); this._sync(); }
  remove(...names) { names.forEach(n => this._set.delete(n)); this._sync(); }
  contains(n) { return this._set.has(n); }
  toggle(n, force) {
    const on = force === undefined ? !this._set.has(n) : !!force;
    on ? this._set.add(n) : this._set.delete(n);
    this._sync();
    return on;
  }
  get length() { return this._set.size; }
  toString() { return [...this._set].join(' '); }
  _sync() { this._el._attrs.class = this.toString(); }
  _setFromString(str) { this._set = new Set(String(str || '').split(/\s+/).filter(Boolean)); }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this._attrs = {};
    this._listeners = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.dataset = {};
    this.classList = new MockClassList(this);
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this._textContent = '';
    this._innerHTML = '';
  }

  get id() { return this._attrs.id || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.classList.toString(); }
  set className(v) { this.classList._setFromString(v); this._attrs.class = this.classList.toString(); }

  get textContent() {
    return this._textContent + this.children.map(c => c.textContent).join('');
  }
  set textContent(v) { this._textContent = String(v == null ? '' : v); this._innerHTML = this._textContent; this.children = []; }

  get innerHTML() { return this._innerHTML; }
  set innerHTML(v) {
    // Stored verbatim; markup is not parsed. Text is approximated by stripping tags.
    this._innerHTML = String(v == null ? '' : v);
    this._textContent = this._innerHTML.replace(/<[^>]*>/g, '');
    this.children = [];
  }

  setAttribute(name, value) {
    const v = String(value);
    this._attrs[name] = v;
    if (name === 'id') this.ownerDocument && this.ownerDocument._index(this);
    if (name === 'class') this.classList._setFromString(v);
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[key] = v;
    }
  }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null; }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name); }
  removeAttribute(name) { delete this._attrs[name]; if (name === 'class') this.classList._setFromString(''); }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    if (this.ownerDocument) this.ownerDocument._indexTree(child);
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) { this.children.splice(i, 1); child.parentNode = null; }
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(node) {
    if (node === this) return true;
    return this.children.some(c => c.contains(node));
  }

  addEventListener(type, fn, opts) {
    if (typeof fn !== 'function') return;
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    const list = this._listeners.get(type);
    if (list.some(l => l.fn === fn)) return;
    list.push({ fn, once: !!(opts && typeof opts === 'object' && opts.once) });
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(type, list.filter(l => l.fn !== fn));
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    let node = this;
    while (node) {
      event.currentTarget = node;
      const list = (node._listeners.get(event.type) || []).slice();
      for (const l of list) {
        if (l.once) node.removeEventListener(event.type, l.fn);
        l.fn.call(node, event);
      }
      if (!event.bubbles || event._stopped) break;
      node = node.parentNode;
    }
    return !event.defaultPrevented;
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && (this._attrs.type === 'checkbox' || this.type === 'checkbox')) {
      this.checked = !this.checked;
    }
    this.dispatchEvent(new MockEvent('click', { bubbles: true }));
    if (this.tagName === 'INPUT' && (this._attrs.type === 'checkbox' || this.type === 'checkbox')) {
      this.dispatchEvent(new MockEvent('change', { bubbles: true }));
    }
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
}

class MockStorage {
  constructor() { this._data = new Map(); }
  get length() { return this._data.size; }
  key(i) { return [...this._data.keys()][i] ?? null; }
  getItem(k) { return this._data.has(String(k)) ? this._data.get(String(k)) : null; }
  setItem(k, v) { this._data.set(String(k), String(v)); }
  removeItem(k) { this._data.delete(String(k)); }
  clear() { this._data.clear(); }
}

function createMockDOM() {
  const byId = new Map();
  const document = {
    _index(el) { if (el.id) byId.set(el.id, el); },
    _indexTree(el) { this._index(el); el.children.forEach(c => this._indexTree(c)); },
    createElement(tag) { return new MockElement(tag, document); },
    getElementById(id) { return byId.get(String(id)) || null; },
    /** Create (or reuse) an element with the given id and attach it to body. */
    register(id, tag = 'div', attrs = {}) {
      let el = byId.get(id);
      if (!el) {
        el = new MockElement(tag, document);
        el.id = id;
        document.body.appendChild(el);
      }
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class' || k === 'className') el.className = v;
        else if (k === 'type') { el.type = v; el.setAttribute('type', v); }
        else el.setAttribute(k, v);
      }
      return el;
    },
    activeElement: null,
  };
  document.body = new MockElement('body', document);
  document.documentElement = new MockElement('html', document);
  document.documentElement.appendChild(document.body);
  document.activeElement = document.body;

  const localStorage = new MockStorage();
  const windowListeners = new MockElement('window', document);
  const window = {
    document,
    localStorage,
    Event: MockEvent,
    addEventListener: windowListeners.addEventListener.bind(windowListeners),
    removeEventListener: windowListeners.removeEventListener.bind(windowListeners),
    dispatchEvent: windowListeners.dispatchEvent.bind(windowListeners),
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 800,
  };
  return { window, document, localStorage, Event: MockEvent };
}

module.exports = { createMockDOM, MockElement, MockEvent, MockStorage };
