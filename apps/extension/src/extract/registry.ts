/** Maps ephemeral field ids to live elements. Never leaves the content script (SPEC §6.4, rule 4). */
export interface RegistryEntry {
  el: WeakRef<Element>;
  /** For radio / checkbox groups: one element per entry in `options`, same order. */
  members?: WeakRef<Element>[];
}

export class ElementRegistry {
  private entries = new Map<string, RegistryEntry>();

  clear(): void {
    this.entries.clear();
  }

  set(id: string, el: Element, members?: Element[]): void {
    this.entries.set(id, {
      el: new WeakRef(el),
      ...(members ? { members: members.map((m) => new WeakRef(m)) } : {}),
    });
  }

  get(id: string): Element | undefined {
    return this.entries.get(id)?.el.deref();
  }

  members(id: string): Element[] {
    return (this.entries.get(id)?.members ?? []).flatMap((m) => m.deref() ?? []);
  }

  /** True if `el` is a registered field element or a member of a registered group. */
  has(el: Element): boolean {
    for (const e of this.entries.values()) {
      if (e.el.deref() === el) return true;
      if (e.members?.some((m) => m.deref() === el)) return true;
    }
    return false;
  }

  get size(): number {
    return this.entries.size;
  }
}
