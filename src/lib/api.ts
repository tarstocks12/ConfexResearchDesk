import { notifyCloudDataChanged } from "./cloudSync";

const READ_ONLY_OR_CONTROL_PATHS = [
  "/api/events-intel/sync-hydrate",
  "/api/events-intel/fetch-google-sheet",
  "/api/events-intel/cancel-scan",
  "/api/events-intel/cancel-speaker-scan",
];

export async function postJson<T>(
  url: string,
  body: Record<string, unknown>
): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }

  if (
    url.startsWith("/api/events-intel/") &&
    !READ_ONLY_OR_CONTROL_PATHS.some((p) => url.startsWith(p))
  ) {
    notifyCloudDataChanged();
  }

  return data as T;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | undefined>>
): void {
  const escapeCell = (val: string | number | undefined) => {
    const str = String(val ?? "");
    if (/[",\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const csvLines = [
    headers.map(escapeCell).join(","),
    ...rows.map((r) => r.map(escapeCell).join(",")),
  ];
  const blob = new Blob([csvLines.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
