export const COMPRESSION_TOOL_NAMES = [
  'compress',
  'decompress',
  'search_context',
  'acp_status',
] as const

export type CompressionToolName = (typeof COMPRESSION_TOOL_NAMES)[number]

export const isCompressionTool = (name: string): name is CompressionToolName =>
  (COMPRESSION_TOOL_NAMES as readonly string[]).includes(name)
