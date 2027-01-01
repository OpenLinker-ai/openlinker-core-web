export function privacyPathname(path = "") {
  for (let round = 0; round < 4 && path.includes("%"); round++) {
    const decoded = path.replace(/%([a-f0-9]{2})/gi, (_, pair) => String.fromCharCode(parseInt(pair, 16)));
    if (decoded === path) break;
    path = decoded;
  }
  return path.replace(/[\\/]+/g, "/");
}
