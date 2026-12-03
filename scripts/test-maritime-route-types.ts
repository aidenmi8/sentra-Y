type MaritimeExports = keyof typeof import('../src/app/api/maritime/route');
type AssertNever<T extends never> = T;

// Catch the invalid cache-helper export even before Next generates its route checks.
export type MaritimeCacheHelperIsPrivate = AssertNever<Extract<MaritimeExports, 'getCachedAisShip'>>;
