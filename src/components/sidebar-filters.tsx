import { memo } from "react"
import {
  Button,
  Checkbox,
  CheckboxGroup,
  Focusable,
  Label,
  ToggleButton,
  Tooltip,
  TooltipTrigger,
} from "react-aria-components"
import { sourceLabels, type Source } from "../catalog-types"
import type { deriveCategories } from "../categories"
import { oneYearAgoDate } from "../presentation"

export const SidebarFilters = memo(function SidebarFilters({
  categories,
  topics,
  sources,
  sourceOptions,
  licenses,
  licenseOptions,
  pushed,
  includeArchived,
  includeForks,
  hasQuery,
  onQualify,
  onSetSelectedQualifiers,
  onClearAll,
}: {
  categories: ReturnType<typeof deriveCategories>
  topics: string[]
  sources: string[]
  sourceOptions: Source[]
  licenses: string[]
  licenseOptions: string[]
  pushed: string[]
  includeArchived: boolean
  includeForks: boolean
  hasQuery: boolean
  onQualify: (key: string, value: string, append?: boolean) => void
  onSetSelectedQualifiers: (key: string, values: string[]) => void
  onClearAll: () => void
}) {
  const yearAgo = oneYearAgoDate()
  return (
    <div className="sidebar-content">
      <fieldset className="group">
        <legend>Category</legend>
        {categories.map((category) => (
          <ToggleButton
            key={category.label}
            className="category"
            data-category={category.label}
            isSelected={category.topic ? topics.includes(category.topic) : !topics.length}
            onPress={() => onQualify("topic", category.topic)}
          >
            {category.label}
            <span>{category.count}</span>
          </ToggleButton>
        ))}
      </fieldset>
      <CheckboxGroup
        className="group"
        name="source"
        value={sources}
        onChange={(values) => onSetSelectedQualifiers("source", values)}
      >
        <Label>Source</Label>
        {sourceOptions.map((source) => (
          <Checkbox key={source} className="check" value={source}>
            <span className="checkbox-mark" />
            {sourceLabels[source]}
          </Checkbox>
        ))}
      </CheckboxGroup>
      <CheckboxGroup
        className="group license-group"
        name="license"
        value={licenses}
        onChange={(values) => onSetSelectedQualifiers("license", values)}
      >
        <Label>License</Label>
        {[...new Set([...licenseOptions.map((license) => license.toLowerCase()), ...licenses])].map(
          (license) => (
            <Checkbox key={license} className="check" value={license}>
              <span className="checkbox-mark" />
              {licenseOptions.find((option) => option.toLowerCase() === license) ?? license}
            </Checkbox>
          ),
        )}
      </CheckboxGroup>
      <fieldset className="group">
        <legend>Activity</legend>
        <Checkbox
          className="check"
          name="pushed"
          isSelected={pushed.includes(`>=${yearAgo}`)}
          isIndeterminate={pushed.length > 0 && !pushed.includes(`>=${yearAgo}`)}
          onChange={(checked) => onQualify("pushed", checked ? `>=${oneYearAgoDate()}` : "")}
        >
          <span className="checkbox-mark" />
          Updated in the last year
        </Checkbox>
        <Checkbox
          className="check"
          name="archived"
          isSelected={includeArchived}
          onChange={(checked) => onQualify("archived", checked ? "" : "false")}
        >
          <span className="checkbox-mark" />
          Include archived
        </Checkbox>
        <Checkbox
          className="check"
          name="fork"
          isSelected={includeForks}
          onChange={(checked) => onQualify("fork", checked ? "" : "false")}
        >
          <span className="checkbox-mark" />
          Include forks
        </Checkbox>
      </fieldset>
      {!hasQuery ? (
        <TooltipTrigger delay={0}>
          <Focusable>
            <span className="disabled-trigger" tabIndex={0}>
              <Button className="clear" isDisabled>
                Clear all filters
              </Button>
            </span>
          </Focusable>
          <Tooltip className="tooltip" offset={6}>
            No active filters to clear.
          </Tooltip>
        </TooltipTrigger>
      ) : (
        <Button className="clear" onPress={onClearAll}>
          Clear all filters
        </Button>
      )}
    </div>
  )
})
