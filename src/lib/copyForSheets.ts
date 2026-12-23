function parseCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

function csvToTsv(csvText: string): { tsv: string; rowCount: number } {
  const rows = parseCsvRows(csvText);
  const tsvLines = rows.map((row) =>
    row
      .map((cell) =>
        String(cell ?? "")
          .replace(/\t/g, " ")
          .replace(/\r\n|\r|\n/g, " ")
      )
      .join("\t")
  );
  return {
    tsv: tsvLines.join("\n"),
    rowCount: Math.max(0, rows.length - 1),
  };
}

function fallbackExecCopy(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

export async function copyCsvEndpointForGoogleSheets(
  exportUrl: string
): Promise<{ rowCount: number }> {
  const res = await fetch(exportUrl);
  if (!res.ok) {
    throw new Error("Could not load table data to copy.");
  }
  const csvText = await res.text();
  const { tsv, rowCount } = csvToTsv(csvText);
  if (!tsv || rowCount === 0) {
    throw new Error("No rows available to copy for the current filter.");
  }

  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(tsv);
      copied = true;
    } catch {
      copied = fallbackExecCopy(tsv);
    }
  } else {
    copied = fallbackExecCopy(tsv);
  }

  if (!copied) {
    throw new Error(
      "Clipboard access was blocked by the browser. Please allow clipboard permission or use Export CSV."
    );
  }

  return { rowCount };
}
