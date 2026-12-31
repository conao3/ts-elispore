import type { ReactNode, Ref } from "react"
import { X } from "lucide-react"
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components"

/** The filters of narrow screens. The surrounding `DialogTrigger` opens and closes them. */
export function MobileFilterSheet({
  error,
  resultCount,
  editQueryRef,
  onEditQuery,
  onClearAll,
  children,
}: {
  error: string
  resultCount: number
  editQueryRef: Ref<HTMLButtonElement>
  onEditQuery: () => void
  onClearAll: () => void
  children: ReactNode
}) {
  return (
    <ModalOverlay className="filter-overlay" isDismissable>
      <Modal className="filter-modal">
        <Dialog className="filter-dialog" aria-label="Package filters">
          {({ close }) => (
            <>
              <div className="sheet-heading">
                <Heading slot="title">Filters</Heading>
                <Button className="icon-button" aria-label="Close filters" onPress={close}>
                  <X size={20} aria-hidden="true" />
                </Button>
              </div>
              <div className="sheet-content">
                {error && (
                  <div className="sheet-error" role="alert">
                    <p>{error}</p>
                    <div className="sheet-error-actions">
                      <Button
                        ref={editQueryRef}
                        className="clear edit-query-button"
                        onPress={() => {
                          close()
                          onEditQuery()
                        }}
                      >
                        Edit search query
                      </Button>
                      <Button className="clear" onPress={onClearAll}>
                        Clear all filters
                      </Button>
                    </div>
                  </div>
                )}
                {children}
              </div>
              <div className="sheet-footer">
                <Button
                  className="show-results"
                  onPress={() => {
                    close()
                    if (error) onEditQuery()
                  }}
                >
                  {error
                    ? "Edit search query"
                    : `Show ${resultCount.toLocaleString("en")} packages`}
                </Button>
              </div>
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
