export function createRequire(): () => never {
  return () => {
    throw new Error("The playground does not load modules from disk.");
  };
}
