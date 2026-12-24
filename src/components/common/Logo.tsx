/** RepoKavach mark: a shield ("kavach") around a code branch. Same drawing as public/favicon.svg. */
export function Logo({ className = '' }: { className?: string }) {
  return <img src="/favicon.svg" alt="" className={`rounded-lg shadow-glow-blue shrink-0 ${className}`} />;
}
