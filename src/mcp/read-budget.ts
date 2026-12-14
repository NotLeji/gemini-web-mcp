export interface ReadBudgetOptions {
  windowMs?: number;
  softChars?: number;
  hardChars?: number;
  now?: () => number;
}

interface BudgetEntry {
  at: number;
  chars: number;
}

export class ReadBudget {
  private windowMs: number;
  private softChars: number;
  private hardChars: number;
  private readonly now: () => number;
  private readonly entries: BudgetEntry[] = [];

  constructor(options: ReadBudgetOptions = {}) {
    this.windowMs = options.windowMs ?? 120_000;
    this.softChars = options.softChars ?? 120_000;
    this.hardChars = options.hardChars ?? 250_000;
    this.now = options.now ?? (() => Date.now());
  }

  configure(options: { windowMs: number; softChars: number; hardChars: number }): void {
    this.windowMs = options.windowMs;
    this.softChars = options.softChars;
    this.hardChars = options.hardChars;
  }

  private prune(): void {
    const cutoff = this.now() - this.windowMs;
    while (this.entries.length > 0 && this.entries[0]!.at < cutoff) {
      this.entries.shift();
    }
  }

  record(chars: number): void {
    if (chars <= 0) {
      return;
    }
    this.prune();
    this.entries.push({ at: this.now(), chars });
  }

  used(): number {
    this.prune();
    let total = 0;
    for (const entry of this.entries) {
      total += entry.chars;
    }
    return total;
  }

  overSoft(): boolean {
    return this.used() >= this.softChars;
  }

  overHard(): boolean {
    return this.used() >= this.hardChars;
  }

  formatSoftWarning(usedChars = this.used()): string {
    return `[Note: Rolling read budget is high (${usedChars}/${this.hardChars} chars in ${Math.round(this.windowMs / 1000)}s). Prefer answering now and continuing next turn to avoid context loss.]`;
  }
}
