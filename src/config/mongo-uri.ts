export function disableRetryableWrites(uri: string): string {
  const fragmentIndex = uri.indexOf("#");
  const connectionString = fragmentIndex === -1 ? uri : uri.slice(0, fragmentIndex);
  const fragment = fragmentIndex === -1 ? "" : uri.slice(fragmentIndex);
  const queryIndex = connectionString.indexOf("?");
  const base = queryIndex === -1 ? connectionString : connectionString.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : connectionString.slice(queryIndex + 1);
  const options = query.split("&").filter((option) => {
    if (!option) return false;
    const equalsIndex = option.indexOf("=");
    const rawName = equalsIndex === -1 ? option : option.slice(0, equalsIndex);
    try {
      return decodeURIComponent(rawName.replace(/\+/g, " ")).toLowerCase() !== "retrywrites";
    } catch {
      return true;
    }
  });
  options.push("retryWrites=false");
  return `${base}?${options.join("&")}${fragment}`;
}
