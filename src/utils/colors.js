function normalizeColorName(value) {
  if (typeof value !== 'string') throw new Error('Enter a color name.');
  const name = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (!name || name.length > 40 || !/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .&/'-]*$/u.test(name)) {
    throw new Error('Use a color name of up to 40 characters containing letters, numbers, spaces, or . & / apostrophe and hyphen.');
  }
  return { name, key: name.toLocaleLowerCase('en-US') };
}

module.exports = { normalizeColorName };
