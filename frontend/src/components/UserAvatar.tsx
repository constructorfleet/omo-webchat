import { useState } from "react";

export interface UserAvatarProps {
  readonly displayName: string;
  readonly avatarUrl?: string | undefined;
}

export function UserAvatar({ displayName, avatarUrl }: UserAvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = displayName.trim().split(/\s+/).slice(0, 2)
    .map((part) => part.charAt(0)).join("").toLocaleUpperCase();

  return (
    <span className="th-user-menu-avatar" aria-hidden="true">
      {avatarUrl && !imageFailed
        ? <img src={avatarUrl} alt="" onError={() => setImageFailed(true)} />
        : initials}
    </span>
  );
}
