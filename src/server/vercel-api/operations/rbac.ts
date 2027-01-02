/**
 * The older address of role assignments. It used to skip the rank check, so a
 * manager could make anyone, also themselves, the owner. Now it is the same
 * handler as /operations/roles.
 */
export { POST } from "./roles.js";
