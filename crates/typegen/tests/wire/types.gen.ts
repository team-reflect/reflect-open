
export type Change = 
/**
 * A new or changed note.
 */
| { kind: "noteSaved";
"newNote": Note
"parent": string | null
}
| { kind: "allGone";
}

export type Note = {
/**
 * The path.
 *
 * Relative to the root.
 */
"notePath": string
"sizeBytes": number
"score": number | null
"default"?: boolean | undefined
"tags"?: Array<string> | undefined
"places": Record<string, Place>
}

/**
 * Where a note lives.
 */
export type Place = 
| "local-disk"
| "cloud"
| "x:other"
