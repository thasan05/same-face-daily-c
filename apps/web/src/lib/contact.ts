/** Public contact details shown in the site's header and footer. Add links here; empty values are hidden. */
export const CONTACT = {
  email: "tanvirhasan.career@gmail.com",
  website: "",
  /** Extra profiles, shown after Instagram, e.g. { label: "LinkedIn", href: "https://…" }. */
  links: [] as { label: string; href: string }[],
};

export const instagramUrl = (username: string) => `https://www.instagram.com/${username}/`;
