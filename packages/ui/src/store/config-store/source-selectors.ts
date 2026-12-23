import { shallow } from "zustand/shallow";
import type { CustomProxyGroup } from "@subboost/core/types/config";
import type { ConfigState, SubscriptionSource } from "./definitions";

/** Returns the previous array while no item changed in a way that `isSame` can see. */
function createListSelector<Item>(
  select: (state: ConfigState) => Item[],
  isSame: (left: Item, right: Item) => boolean,
) {
  let previous: Item[] = [];
  return (state: ConfigState): Item[] => {
    const items = select(state);
    const isUnchanged = items.length === previous.length &&
      items.every((item, index) => isSame(item, previous[index]));
    if (!isUnchanged) previous = items;
    return previous;
  };
}

/**
 * Selects the given fields of every source. Typing a source URL replaces `state.sources` on every key;
 * components that only show source names use this to stay out of those updates.
 */
export function createSourcesSelector<Key extends keyof SubscriptionSource>(
  ...keys: Key[]
): (state: ConfigState) => Pick<SubscriptionSource, Key>[] {
  return createListSelector(
    (state) => state.sources,
    (left, right) => keys.every((key) => left[key] === right[key]),
  );
}

/**
 * Selects the custom groups for components that do not read `advanced`. It holds the member lists and
 * filters, which change with every character of a regex and every moved member.
 */
export const selectCustomGroupsWithoutAdvanced: (state: ConfigState) => Omit<CustomProxyGroup, "advanced">[] =
  createListSelector(
    (state) => state.customProxyGroups,
    ({ advanced: _left, ...left }, { advanced: _right, ...right }) => shallow(left, right),
  );
