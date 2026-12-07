/**
 * jsdom은 matchMedia를 구현하지 않으므로 최소 목을 제공한다.
 */
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = ((query: string) => {
    const listeners = new Set<EventListener>();
    const mql = {
      media: query,
      matches: false,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener(_type: string, listener: EventListener) {
        listeners.add(listener);
      },
      removeEventListener(_type: string, listener: EventListener) {
        listeners.delete(listener);
      },
      dispatchEvent: () => true,
    };
    return mql as unknown as MediaQueryList;
  }) as unknown as typeof window.matchMedia;
}
