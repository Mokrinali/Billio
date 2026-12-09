// Just enough XML for the RS waybill service: its answers are plain nested elements with text.
// Attributes and namespace prefixes are read past (an element is known by its local name).

export interface XmlNode {
  /** Local name, without a namespace prefix. */
  name: string;
  children: XmlNode[];
  /** Text directly inside the element (entities decoded). */
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const value = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) ? String.fromCodePoint(value) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[char]};`);
}

const localName = (qualified: string) => qualified.slice(qualified.indexOf(':') + 1);

/** Parses a document; throws on broken markup. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#document', children: [], text: '' };
  const stack: XmlNode[] = [root];
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    const textEnd = lt < 0 ? xml.length : lt;
    if (textEnd > i) stack[stack.length - 1]!.text += decode(xml.slice(i, textEnd));
    if (lt < 0) break;
    if (xml.startsWith('<?', lt)) {
      i = xml.indexOf('?>', lt) + 2;
    } else if (xml.startsWith('<!--', lt)) {
      i = xml.indexOf('-->', lt) + 3;
    } else if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt);
      stack[stack.length - 1]!.text += xml.slice(lt + 9, end);
      i = end + 3;
    } else if (xml.startsWith('<!', lt)) {
      i = xml.indexOf('>', lt) + 1;
    } else if (xml[lt + 1] === '/') {
      const end = xml.indexOf('>', lt);
      const name = localName(xml.slice(lt + 2, end).trim());
      const open = stack.pop();
      if (!open || open.name !== name) throw new Error(`XML: unexpected </${name}>`);
      i = end + 1;
    } else {
      const end = xml.indexOf('>', lt);
      if (end < 0) throw new Error('XML: unterminated tag');
      const inner = xml.slice(lt + 1, end);
      const selfClosing = inner.endsWith('/');
      const name = localName((selfClosing ? inner.slice(0, -1) : inner).trim().split(/\s/)[0]!);
      const node: XmlNode = { name, children: [], text: '' };
      stack[stack.length - 1]!.children.push(node);
      if (!selfClosing) stack.push(node);
      i = end + 1;
    }
    if (i <= 0) throw new Error('XML: unterminated markup');
  }
  if (stack.length !== 1) throw new Error('XML: unclosed elements');
  return root;
}

/** The first descendant (depth first) with this name. */
export function find(node: XmlNode, name: string): XmlNode | undefined {
  for (const child of node.children) {
    if (child.name === name) return child;
    const found = find(child, name);
    if (found) return found;
  }
  return undefined;
}

/** Direct children with this name. */
export function childrenNamed(node: XmlNode | undefined, name: string): XmlNode[] {
  return node ? node.children.filter((child) => child.name === name) : [];
}

/** Text of a direct child (trimmed), or "" when there is none. */
export function childText(node: XmlNode | undefined, name: string): string {
  return node?.children.find((child) => child.name === name)?.text.trim() ?? '';
}

/** `<name>value</name>` for each entry, values escaped. */
export function elements(fields: Record<string, string | number | null | undefined>): string {
  return Object.entries(fields)
    .map(([name, value]) => `<${name}>${value === null || value === undefined ? '' : escapeXml(String(value))}</${name}>`)
    .join('');
}
