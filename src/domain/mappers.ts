import { toXML } from "jstoxml";
import type { TorznabItem } from "./models/TorznabItem.ts";

function toAttribute<T = unknown>(name: string, value: T | undefined) {
  if (value == null) {
    return [];
  }

  return [
    {
      "torznab:attr": {
        _attrs: {
          name: name,
          value: value,
        },
      },
    },
  ];
}

function mapAttributes(item: TorznabItem) {
  return [
    ...toAttribute("category", item.category),
    ...toAttribute("size", item.size),
    ...(item.type === "tv" && item.season
      ? [
          {
            "torznab:attr": {
              _attrs: {
                name: "season",
                value: item.season,
              },
            },
          },
        ]
      : []),
    ...(item.type === "tv" && item.episode
      ? [
          {
            "torznab:attr": {
              _attrs: {
                name: "episode",
                value: item.episode,
              },
            },
          },
        ]
      : []),
    ...toAttribute("comments", item.comments),
    ...toAttribute("grabs", item.grabs),
    ...toAttribute("usenetdate", item.usenetdate),
  ];
}

/**
 * A link starting with `/` points at norznab itself (a deferred download):
 * resolve it against the origin the \*arr used to reach us, which is by
 * definition reachable from it.
 */
function absoluteLink(link: string, baseUrl: string | undefined): string {
  return baseUrl && link.startsWith("/") ? new URL(link, baseUrl).href : link;
}

export const getTorznabRssXml = (
  items: TorznabItem[] = [],
  baseUrl?: string,
): string => {
  const itemsXml = items.map((item) => {
    const link = absoluteLink(item.link, baseUrl);
    return {
      item: [
        { title: item.title },
        { guid: item.guid ?? link },
        { link },
        ...(item.pubDate ? [{ pubDate: item.pubDate }] : []),
        ...(item.description ? [{ description: item.description }] : []),
        {
          enclosure: {
            _attrs: {
              url: link,
              length: item.size ?? 0,
              type: "application/x-bittorrent",
            },
          },
        },
        ...mapAttributes(item),
      ],
    };
  });

  return toXML(
    {
      rss: {
        _attrs: {
          version: "2.0",
          "xmlns:torznab": "http://torznab.com/schemas/2.0",
        },
        channel: [
          { title: "Norznab API" },
          { link: "http://localhost:3000" },
          { description: "Torznab-compatible API" },
          { language: "en-us" },
          ...itemsXml,
        ],
      },
    },
    {
      header: true,
      indent: "  ",
    },
  );
};
