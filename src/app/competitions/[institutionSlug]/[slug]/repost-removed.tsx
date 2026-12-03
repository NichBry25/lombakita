import { ButtonLink } from "@/components/ui";

// What a taken-down repost answers at its old address. It names nothing of the repost.
export function RepostRemoved() {
  return (
    <main>
      <section className="page-shell stack-md">
        <h1>Info lomba ini sudah diturunkan.</h1>
        <div>
          <ButtonLink href="/competitions" variant="primary">
            Lihat lomba lain
          </ButtonLink>
        </div>
      </section>
    </main>
  );
}
