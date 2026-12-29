// a blank line in an env file and a compose ${VAR:-} both arrive as an empty string, which ?? would keep, so blank reads as unset
export function setting(name: string, fallback: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name]?.trim();
  return value ? value : fallback;
}
