import "server-only";

import snapshot from "./registered-warehouses.json";
import type { RegisteredWarehouseList } from "./registered-warehouses";

/**
 * The saved copy of WDRA's list of registered warehouses. It is read on the
 * server only: the contact numbers in it are shown to signed-in people, never
 * shipped to every visitor's browser.
 */
export const REGISTERED_WAREHOUSES = snapshot as unknown as RegisteredWarehouseList;
