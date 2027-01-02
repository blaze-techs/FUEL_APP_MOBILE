/**
 * Where old invitation links (/join/...) lead. They carried the station and the
 * role inside the link and were never checked with the station's records, so
 * whoever used one saw an empty app. Invitations are `/?invite=` links now.
 */
import { Fuel } from "lucide-react";
import { Link } from "react-router";

export default function InviteAccept() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-100 p-4 text-gray-900 dark:bg-gray-950 dark:text-white">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-900">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
          <Fuel size={24} />
        </span>
        <h1 className="text-xl font-bold">This invitation is too old</h1>
        <p className="text-sm">
          It was made with an earlier version and no longer opens the station.
          Ask the station to invite you again: Team Manager, Access, Invite by
          email.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link className="btn btn-primary" to="/sign-in">
            Sign in
          </Link>
          <Link className="btn btn-outline" to="/station-access">
            I have a name and password
          </Link>
        </div>
      </div>
    </main>
  );
}
