// Whether a layout shows a status block of `mod`, with layout options applied.
// From Spotify Mini (herdr-powertools, MIT, Copyright (c) 2026 Jeff Arese).

function optionHidden(tree, values) {
  const set = new Map();
  for (const [key, option] of Object.entries(tree?.options ?? {})) {
    const value = values?.[key];
    const patches = option?.set?.[value === true ? "on" : value === false ? "off" : value];
    for (const [id, patch] of Object.entries(patches ?? {}))
      if (patch && "hidden" in patch) set.set(id, patch.hidden === true);
  }
  return set;
}

export function hasStatus(tree, values, mod) {
  const set = optionHidden(tree, values);
  const hidden = (node) => set.get(node.id) ?? Boolean(node.hidden);
  const shown = (node) => {
    if (!node || hidden(node)) return false;
    if (node.type === "stack") {
      const children = (node.children ?? []).filter((child) => !hidden(child));
      return shown(children.find((child) => child.id === node.active) ?? children[0]);
    }
    return (node.content?.mod === mod && Boolean(node.content.props?.statusBlock)) || Boolean(node.children?.some(shown));
  };
  return shown(tree);
}
