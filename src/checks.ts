import * as z from "zod"

export * from "./checks-data.ts"

export const checksSchema = z
  .object({
    version: z.number().int().positive(),
    generatedAt: z.iso.datetime({ offset: true }),
    rules: z.array(
      z.object({
        id: z.string().min(1),
        title: z.string(),
        description: z.string(),
        level: z.enum(["required", "advice"]),
        sources: z
          .array(z.object({ label: z.string().min(1), url: z.url(), quote: z.string().min(1) }))
          .min(1),
      }),
    ),
    results: z.record(
      z.string(),
      z.object({
        version: z.string(),
        failed: z.array(z.string()),
        skipped: z.array(z.string()).optional(),
        error: z.string().optional(),
      }),
    ),
  })
  .superRefine((report, context) => {
    const ids = new Set(report.rules.map((rule) => rule.id))
    if (ids.size !== report.rules.length)
      context.addIssue({ code: "custom", message: "Duplicate rule IDs" })
    for (const result of Object.values(report.results)) {
      if ([...result.failed, ...(result.skipped ?? [])].some((id) => !ids.has(id)))
        context.addIssue({ code: "custom", message: "Unknown rule in result" })
    }
  })
