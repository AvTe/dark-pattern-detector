// Category ids + labels (CONTRACT section 1). Colors come from CSS tokens (--cat-<id>).
export const CATEGORIES = [
  { id: "fake_urgency", label: "Fake Urgency" },
  { id: "scarcity", label: "Scarcity" },
  { id: "confirmshaming", label: "Confirmshaming" },
  { id: "hidden_costs", label: "Hidden Costs" },
  { id: "forced_action", label: "Forced Action" },
];

export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));

export const categoryLabel = (id) => CATEGORY_LABEL[id] || id;
