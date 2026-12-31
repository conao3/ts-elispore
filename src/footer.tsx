import type { ReactNode } from "react"
import { ArrowUpRight, BookOpen, Briefcase, GitPullRequest, LayoutGrid } from "lucide-react"
import { Link } from "react-aria-components"
import { base } from "./site"

export function Github({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 19c-4.3 1.3-4.3-2.2-6-2.7M15 22v-3.9a3.4 3.4 0 0 0-.9-2.7c3-.3 6.2-1.5 6.2-7A5.4 5.4 0 0 0 18.8 4a5 5 0 0 0-.1-3S17.5.7 15 2.4a13.4 13.4 0 0 0-7 0C5.5.7 4.3 1 4.3 1a5 5 0 0 0-.1 3 5.4 5.4 0 0 0-1.5 3.8c0 5.5 3.2 6.7 6.2 7A3.4 3.4 0 0 0 8 17.5V22" />
    </svg>
  )
}

function XIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.17h1.7L7.4 4.74H5.58l11.09 14.43Z" />
    </svg>
  )
}

type ActivityLink = {
  href: string
  label: string
  icon: ReactNode
  primary?: boolean
}

const activities: ActivityLink[] = [
  {
    href: "https://s.conao3.com/",
    label: "Blog (Conao3 Notes)",
    icon: <BookOpen size={14} aria-hidden="true" />,
    primary: true,
  },
  {
    href: "https://s.conao3.com/en/portfolio/",
    label: "Portfolio",
    icon: <Briefcase size={14} aria-hidden="true" />,
    primary: true,
  },
  {
    href: "https://s.conao3.com/sites/",
    label: "Tools",
    icon: <LayoutGrid size={14} aria-hidden="true" />,
  },
  {
    href: "https://s.conao3.com/en/contributions/",
    label: "OSS Contributions",
    icon: <GitPullRequest size={14} aria-hidden="true" />,
  },
  { href: "https://github.com/conao3", label: "GitHub", icon: <Github size={14} /> },
  { href: "https://x.com/conao_3", label: "X (@conao_3)", icon: <XIcon size={13} /> },
]

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-grid">
          <section className="footer-author">
            <div className="footer-profile">
              <img
                className="footer-avatar"
                src={`${base}icon.jpg`}
                alt="conao3"
                width={40}
                height={40}
                loading="lazy"
                decoding="async"
              />
              <div>
                <p className="footer-name">conao3</p>
                <p className="footer-bio">
                  Software engineer building backend services, web apps, and open-source tools.
                </p>
              </div>
            </div>
            <nav className="footer-links" aria-label="Author links">
              {activities.map((link) => (
                <Link
                  key={link.href}
                  className={link.primary ? "footer-link footer-link-primary" : "footer-link"}
                  href={link.href}
                  target="_blank"
                  rel="noopener"
                >
                  {link.icon}
                  {link.label}
                </Link>
              ))}
            </nav>
          </section>
          <div className="footer-resources">
            <section>
              <Link
                className="footer-writeup"
                href="https://s.conao3.com/blog/2026/972250"
                target="_blank"
                rel="noopener"
              >
                Checklist for Passing MELPA Rules and melpazoid on Your Emacs Package
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
              <p className="footer-writeup-summary">
                How Elispore checks Emacs packages against MELPA rules and melpazoid, and how to fix
                common findings.
              </p>
            </section>
            <ul className="footer-sources">
              <li>
                <Link href={`${base}about/`}>About &amp; rules</Link>
              </li>
              <li>
                <Link href="https://github.com/conao3/ts-elispore" target="_blank" rel="noopener">
                  GitHub (Apache-2.0)
                </Link>
              </li>
              <li>
                <Link href="https://s.conao3.com/en/privacy/" target="_blank" rel="noopener">
                  Privacy Policy
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </footer>
  )
}
