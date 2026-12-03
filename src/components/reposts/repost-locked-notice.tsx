import { ButtonLink, Feedback } from "@/components/ui";

export function RepostLockedNotice({ message, listHref }: { message: string; listHref: string }) {
  return (
    <>
      <Feedback tone="warning">{message}</Feedback>
      <div>
        <ButtonLink href={listHref} variant="outline">
          Kembali ke daftar repost
        </ButtonLink>
      </div>
    </>
  );
}
