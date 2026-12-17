export class SourceText {
  readonly source: string;
  private readonly offsets: Int32Array | null;

  constructor(source: string) {
    this.source = source;
    this.offsets = /[\u0080-\uffff]/.test(source) ? buildByteOffsets(source) : null;
  }

  getByteOffset(index: number): number {
    return this.offsets === null ? index : this.offsets[index];
  }

  countCharacters(byteOffset: number): number {
    if (this.offsets === null) {
      return byteOffset;
    }

    let count = 0;

    for (let index = 0; index < this.source.length && this.offsets[index] < byteOffset; index++) {
      if (this.offsets[index + 1] > this.offsets[index]) {
        count++;
      }
    }

    return count;
  }
}

function buildByteOffsets(source: string): Int32Array {
  const offsets = new Int32Array(source.length + 1);
  let bytes = 0;

  for (let index = 0; index < source.length; index++) {
    offsets[index] = bytes;
    const code = source.codePointAt(index)!;

    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code < 0x10000) {
      bytes += 3;
    } else {
      bytes += 4;
      offsets[++index] = bytes;
    }
  }

  offsets[source.length] = bytes;
  return offsets;
}
