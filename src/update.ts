/** Orders versions such as 0.2.0-beta.2 < 0.2.0 < 0.10.0. */
export function compareVersions(a: string, b: string): number {
  const parts = (version: string) => {
    const [core, pre] = version.replace(/^v/, '').split('-')
    return [...core.split('.').map(Number), pre ? Number(pre.split('.')[1] ?? 0) : Infinity]
  }
  const [x, y] = [parts(a), parts(b)]
  const i = x.findIndex((n, i) => n !== y[i])
  return i < 0 ? 0 : x[i] < y[i] ? -1 : 1
}

export type Release = { tag_name: string; html_url: string; draft: boolean; prerelease: boolean }

/** The newest release that is newer than `version`. Only a prerelease build is offered prereleases. */
export function newer(version: string, releases: Release[]): Release | undefined {
  return releases
    .filter((r) => !r.draft && (version.includes('-') || !r.prerelease))
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name))
    .find((r) => compareVersions(r.tag_name, version) > 0)
}
