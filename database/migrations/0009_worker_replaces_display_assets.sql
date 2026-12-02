-- Regenerating a photo's display variants (new pipeline version, re-processing) replaces its
-- display asset rows. Originals are separate (archive.photos) and stay immutable.
grant delete on archive.photo_assets to sfe_worker;
