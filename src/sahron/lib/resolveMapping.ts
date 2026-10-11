/**
 * How a saved column wiring and auto-matching combine.
 *
 * Kept apart from the importer because that module pulls in the worker, and
 * this is a decision rule with no plumbing in it — the same reason
 * buildFlights is its own module. It is also the rule that went wrong, so it
 * is worth being able to test on its own.
 */

/**
 * The operator's saved wiring laid over an auto-matched baseline.
 *
 * MERGED, not chosen. An earlier version preferred a saved mapping outright
 * whenever it covered the three REQUIRED roles, which is a far lower bar than
 * it sounds: a mapping left over from the old schema wires timestamp, lat and
 * lon and nothing else, so it cleared the bar and discarded the other 41 roles
 * auto-matching had found. The result was a flight whose map drew and whose
 * personal dashboard worked — both read raw columns — while every tab that
 * reads roles was empty.
 *
 * So auto-matching supplies the baseline and the saved wiring overrides it
 * column by column. An administrator who deliberately wired something keeps
 * it; one who simply never wired the rest no longer loses it. Dropping a
 * column from the import is still possible through `ignoredColumns`, which is
 * the field that actually means "not this one" rather than inferring it from
 * absence.
 */
export function mergeSavedOverAuto(
  auto: Record<string, string>,
  savedWiring: Record<string, string>,
  ignoredColumns: string[],
  /** Role ids this platform actually has. A saved wiring naming anything else
   * is ignored rather than applied. */
  knownRoleIds: ReadonlySet<string>,
): Record<string, string> {
  const merged: Record<string, string> = { ...auto };
  for (const [column, roleId] of Object.entries(savedWiring)) {
    // A mapping saved before this module existed carries שובל's role ids —
    // channel1Quality, flightMode, weightOnWheels — because that is the only
    // registry the mapping screen used to offer. Exactly five ids exist in
    // both (timestamp, lat, lon, altitude, altitudeGps), which is why such a
    // mapping leaves the map working and every role-driven tab empty.
    //
    // Applying one of those ids here would be worse than ignoring it: it
    // would overwrite a correct auto-matched role with a name nothing on this
    // platform reads, so a column that WAS wired would become unwired. An id
    // this platform does not have is not a wiring decision, it is a leftover.
    if (!knownRoleIds.has(roleId)) continue;
    // A role holds at most one column, so an explicit wiring displaces
    // whatever auto-matching had put there.
    for (const [other, otherRole] of Object.entries(merged)) {
      if (otherRole === roleId && other !== column) delete merged[other];
    }
    merged[column] = roleId;
  }
  for (const column of ignoredColumns) delete merged[column];
  return merged;
}
