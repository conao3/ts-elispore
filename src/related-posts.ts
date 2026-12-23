export type Post = { title: string; url: string }

const post = (id: string, title: string): Post => ({
  title,
  url: `https://s.conao3.com/blog/2026/${id}`,
})

const init = post("5aa352", "Modern Emacs 31 init.el in 2026: Built-ins, leaf, 4 Packages")
const treeSitter = post("092152", "Minimal Tree-sitter Setup in Emacs 31")
const vow = post("aeda19", "vow: async/await for Emacs Lisp that you can step through in Edebug")
const features = post("26ed0f", "Seven fun new features in Emacs 31, shown in screenshots")

/** Articles whose text covers the package. Matching by title gives false hits. */
const posts: Record<string, Post[]> = {
  async: [vow],
  "async-await": [vow],
  consult: [init],
  leaf: [init],
  "leaf-keywords": [init],
  marginalia: [init],
  orderless: [init],
  promise: [vow],
  "treesit-auto": [treeSitter],
  vertico: [init],
}

/** Every page links to one general article when no article covers the package. */
export function relatedPosts(name: string): { covered: boolean; posts: Post[] } {
  const covered = Object.hasOwn(posts, name) ? posts[name] : undefined
  if (covered) return { covered: true, posts: covered }
  if (/(^|-)ts-mode$|^tree-sitter/.test(name)) return { covered: false, posts: [treeSitter] }
  return { covered: false, posts: [init, features] }
}
