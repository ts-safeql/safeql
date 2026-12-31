const SMALLEST = 15;
const LARGEST = 85;
const KEY_STEP = 2;

/** A divider that sets how much of its parent the panes before it take, in percent. */
export class Splitter {
  private readonly isVertical: boolean;
  private readonly storageKey: string;
  private readonly initialSize: number;

  constructor(private readonly element: HTMLElement) {
    this.isVertical = element.ariaOrientation === "vertical";
    this.storageKey = `safeql-playground-${element.id}`;
    this.initialSize = Number(element.ariaValueNow);
    element.ariaValueMin = String(SMALLEST);
    element.ariaValueMax = String(LARGEST);
    this.resize(Number(this.load() ?? this.initialSize));

    element.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
    });

    element.addEventListener("pointermove", (event) => {
      if (element.hasPointerCapture(event.pointerId)) {
        this.moveTo(event);
      }
    });

    element.addEventListener("dblclick", () => this.save(this.initialSize));
    element.addEventListener("keydown", (event) => this.moveByKey(event));
  }

  private moveTo({ clientX, clientY }: PointerEvent): void {
    const { left, top, width, height } = this.element.parentElement!.getBoundingClientRect();
    const share = this.isVertical ? (clientX - left) / width : (clientY - top) / height;
    this.save(share * 100);
  }

  private moveByKey(event: KeyboardEvent): void {
    const [back, forward] = this.isVertical
      ? ["ArrowLeft", "ArrowRight"]
      : ["ArrowUp", "ArrowDown"];

    if (event.key === back || event.key === forward) {
      event.preventDefault();
      const step = event.key === forward ? KEY_STEP : -KEY_STEP;
      this.save(Number(this.element.ariaValueNow) + step);
    }
  }

  private save(size: number): void {
    this.resize(size);

    try {
      localStorage.setItem(this.storageKey, this.element.ariaValueNow!);
    } catch {
      // A browser can block storage; the layout just won't be remembered.
    }
  }

  private load(): string | null {
    try {
      return localStorage.getItem(this.storageKey);
    } catch {
      return null;
    }
  }

  private resize(size: number): void {
    const allowed = Math.min(LARGEST, Math.max(SMALLEST, size));
    this.element.ariaValueNow = allowed.toFixed(1);
    this.element.parentElement!.style.setProperty(`--${this.element.id}`, `${allowed}%`);
  }
}
