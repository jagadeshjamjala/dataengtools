// The tool's limits, in one place (also listed on /limits/).
export const RECORD_LIMIT = 1000; // records the schema is inferred from
export const FULL_LIMIT = 100 * 1024 * 1024; // files over this are sampled, not read in full
export const SAMPLE_BYTES = 16 * 1024 * 1024; // how much of a big file is read
export const COLLAPSE_LEAVES = 500; // above this many paths the tree starts collapsed, with a search box
