type IntervalPart = "months" | "days" | "time";

const UNITS: ReadonlyMap<string, readonly [IntervalPart, number]> = new Map(
  (
    [
      ["months", 12000, "millennium millennia mil mils"],
      ["months", 1200, "century centuries cent c"],
      ["months", 120, "decade decades dec decs"],
      ["months", 12, "year years yr yrs y"],
      ["months", 1, "month months mon mons"],
      ["days", 7, "week weeks w"],
      ["days", 1, "day days d"],
      ["time", 3600, "hour hours hr hrs h"],
      ["time", 60, "minute minutes min mins m"],
      ["time", 1, "second seconds sec secs s"],
      ["time", 0.001, "millisecond milliseconds msec msecs ms"],
      ["time", 0.000001, "microsecond microseconds usec usecs us"],
    ] as const
  ).flatMap(([part, size, names]) => {
    return names.split(" ").map((name) => [name, [part, size]] as const);
  }),
);

const IGNORED = new Set(["@", "ago"]);

interface IntervalToken {
  readonly part: IntervalPart | null;
  readonly value: number;
}

class IntervalReader {
  hasOneSign(text: string): boolean {
    const parts = this.listParts(text);

    return parts !== null && !(parts.some((part) => part > 0) && parts.some((part) => part < 0));
  }

  private listParts(text: string): number[] | null {
    const totals = { months: 0, days: 0, time: 0 };
    const bare: number[] = [];
    const words = this.listWords(text);

    for (let index = 0; index < words.length; index++) {
      const token = this.readToken(words[index]);
      const unit = UNITS.get(words[index + 1] ?? "");

      if (token === null) {
        return null;
      }

      if (token.part !== null) {
        totals[token.part] += token.value;
        continue;
      }

      if (unit === undefined) {
        bare.push(token.value);
        continue;
      }

      const [part, size] = unit;

      if (part !== "time" && !Number.isInteger(token.value)) {
        return null;
      }

      totals[part] += token.value * size;
      index++;
    }

    return [totals.months, totals.days, totals.time, ...bare];
  }

  private listWords(text: string): string[] {
    return text
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter((word) => !IGNORED.has(word));
  }

  private readToken(token: string): IntervalToken | null {
    const yearsAndMonths = /^([+-]?)(\d+)-(\d+)$/.exec(token);
    const clock = /^([+-]?)(\d+):(\d+)(?::(\d+(?:\.\d+)?))?$/.exec(token);

    if (yearsAndMonths !== null) {
      const [, sign, years, months] = yearsAndMonths;
      return { part: "months", value: this.toSign(sign) * (Number(years) * 12 + Number(months)) };
    }

    if (clock !== null) {
      const [, sign, hours, minutes, seconds = "0"] = clock;
      const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
      return { part: "time", value: this.toSign(sign) * total };
    }

    return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(token) ? { part: null, value: Number(token) } : null;
  }

  private toSign(sign: string): number {
    return sign === "-" ? -1 : 1;
  }
}

export const intervals = new IntervalReader();
