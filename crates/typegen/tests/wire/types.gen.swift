// swift-format-ignore-file

public enum Change: Codable, Sendable, Equatable {
  /// A new or changed note.
  case noteSaved(NoteSaved)
  case allGone

  public struct NoteSaved: Codable, Sendable, Equatable {
    public let newNote: Note
    public let parent: String?

    public init(newNote: Note, parent: String?) {
      self.newNote = newNote
      self.parent = parent
    }

    public func encode(to encoder: any Encoder) throws {
      var container = encoder.container(keyedBy: CodingKeys.self)
      try container.encode(newNote, forKey: .newNote)
      try container.encode(parent, forKey: .parent)
    }
  }

  private enum CodingKeys: String, CodingKey { case tag = "kind" }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    switch try container.decode(String.self, forKey: .tag) {
    case "noteSaved": self = .noteSaved(try NoteSaved(from: decoder))
    case "allGone": self = .allGone
    case let tag:
      throw DecodingError.dataCorruptedError(
        forKey: .tag, in: container, debugDescription: "Unknown Change \(tag)")
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .noteSaved(let value):
      try container.encode("noteSaved", forKey: .tag)
      try value.encode(to: encoder)
    case .allGone: try container.encode("allGone", forKey: .tag)
    }
  }
}

public struct Note: Codable, Sendable, Equatable {
  /// The path.
  ///
  /// Relative to the root.
  public let notePath: String
  public let sizeBytes: UInt64
  public let score: Float?
  public let `default`: Bool?
  public let tags: [String]?
  public let places: [String: Place]

  public init(notePath: String, sizeBytes: UInt64, score: Float?, `default`: Bool? = nil, tags: [String]? = nil, places: [String: Place]) {
    self.notePath = notePath
    self.sizeBytes = sizeBytes
    self.score = score
    self.`default` = `default`
    self.tags = tags
    self.places = places
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(notePath, forKey: .notePath)
    try container.encode(sizeBytes, forKey: .sizeBytes)
    try container.encode(score, forKey: .score)
    try container.encodeIfPresent(`default`, forKey: .`default`)
    try container.encodeIfPresent(tags, forKey: .tags)
    try container.encode(places, forKey: .places)
  }
}

/// Where a note lives.
public enum Place: String, Codable, Sendable, Equatable, CaseIterable {
  case localDisk = "local-disk"
  case cloud = "cloud"
  case other = "x:other"
}
