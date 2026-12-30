import { useEffect } from "react"
import { adsenseClient, adsenseSlot } from "./adsense"
import { hasPackagePages } from "./site"

declare global {
  interface Window {
    adsbygoogle?: unknown[]
  }
}

export function AdSlot({ pushInline = false }: { pushInline?: boolean }) {
  useEffect(() => {
    if (!hasPackagePages || pushInline) return
    try {
      ;(window.adsbygoogle = window.adsbygoogle || []).push({})
    } catch {
      // Blocked scripts leave the reserved space empty.
    }
  }, [pushInline])
  if (!hasPackagePages) return null
  return (
    <aside className="ad-slot" aria-label="Advertisements">
      <span className="ad-slot-label">Advertisements</span>
      <ins
        className="adsbygoogle"
        style={{ display: "block" }}
        data-ad-client={adsenseClient}
        data-ad-slot={adsenseSlot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
      {pushInline && (
        <script
          dangerouslySetInnerHTML={{
            __html: "(window.adsbygoogle = window.adsbygoogle || []).push({});",
          }}
        />
      )}
    </aside>
  )
}
