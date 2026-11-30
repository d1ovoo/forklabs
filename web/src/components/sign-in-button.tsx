import { signInWithGitHub } from "@/app/auth/actions";
import { KeyIcon } from "./github-icon";

export function SignInButton({ className = "" }: { className?: string }) {
  return (
    <form action={signInWithGitHub}>
      <button type="submit" className={`btn-primary ${className}`}>
        <KeyIcon />
        Sign in with GitHub
      </button>
    </form>
  );
}
