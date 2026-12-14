const normalize = (value) => value.normalize("NFKC").toLowerCase();
export function findBooks(books, query, hidden) {
  const words = normalize(query).trim().split(/\s+/);
  return books.filter((v) => {
    if (v.hidden !== hidden) return false;
    const text = normalize(
      [
        v.collection,
        v.tags,
        v.custom_title,
        v.embedded_title,
        v.custom_author,
        v.embedded_author,
        v.title,
        v.path.split(/[\\/]/).pop(),
      ].join(" "),
    );
    return words.every((word) => text.includes(word));
  });
}
