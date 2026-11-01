/** Keeps the head and tail of a long stream, dropping the middle. */
export class CappedBuffer {
  private head = '';
  private tail = '';
  private dropped = 0;

  constructor(private readonly max: number) {}

  get truncated(): boolean {
    return this.dropped > 0;
  }

  append(text: string): void {
    const half = Math.floor(this.max / 2);

    if (this.head.length < half) {
      const take = text.slice(0, half - this.head.length);
      this.head += take;
      text = text.slice(take.length);
    }

    if (!text) return;
    this.tail += text;

    if (this.tail.length > half) {
      this.dropped += this.tail.length - half;
      this.tail = this.tail.slice(-half);
    }
  }

  toString(): string {
    if (!this.dropped) return this.head + this.tail;

    return `${this.head}\n\n[... ${this.dropped} characters omitted ...]\n\n${this.tail}`;
  }
}
