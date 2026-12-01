-- Public "About" text, edited in the admin dashboard and published in the site manifest.
insert into archive.project_settings (key, value, description) values
  ('about_text', '""', 'Introductory text for the About page (plain paragraphs separated by blank lines).')
on conflict (key) do nothing;
