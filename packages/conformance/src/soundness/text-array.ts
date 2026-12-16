export function hasNullElement(text: string, delimiter: string): boolean {
  let inQuotes = false;
  let escaped = false;
  let token = "";

  for (const char of text) {
    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === "\\") {
      escaped = true;
      continue;
    }

    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (inQuotes) {
      continue;
    }

    if (!isElementBoundary(char, delimiter)) {
      token += char;
      continue;
    }

    if (isNullToken(token)) {
      return true;
    }

    token = "";
  }

  return isNullToken(token);
}

function isElementBoundary(char: string, delimiter: string): boolean {
  switch (char) {
    case "{":
    case "}":
      return true;
    default:
      return char === delimiter;
  }
}

function isNullToken(token: string): boolean {
  return token.trim().toLowerCase() === "null";
}
