#!/usr/bin/env bash
# Google Drive access for the GitHub Actions worker, without any key file.
#
# Run in Google Cloud Shell (console.cloud.google.com → the >_ icon):
#   bash <(curl -fsSL https://raw.githubusercontent.com/thasan05/same-face-everyday-c/main/infrastructure/deployment/gcp-drive-setup.sh)
#
# It creates (or reuses) a project, enables the Drive API, creates a service account with no
# permissions, and lets only GitHub Actions runs of this repository act as it (workload
# identity federation). It prints the two values to add as GitHub Actions variables and the
# service account's email, which you share the Drive folder with (Viewer).
set -euo pipefail

REPO="${REPO:-thasan05/same-face-everyday-c}"
PROJECT="${PROJECT:-same-face-everyday-$(printf '%s' "$REPO" | sha1sum | cut -c1-6)}"
SA_NAME=sfe-drive-reader
POOL=github
PROVIDER=sfe-repo

if ! gcloud projects describe "$PROJECT" >/dev/null 2>&1; then
  gcloud projects create "$PROJECT" --name="SAME FACE EVERYDAY"
fi
gcloud config set project "$PROJECT" >/dev/null
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')

gcloud services enable drive.googleapis.com iamcredentials.googleapis.com sts.googleapis.com

SA="$SA_NAME@$PROJECT.iam.gserviceaccount.com"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create "$SA_NAME" --display-name="SAME.FACE.EVERYDAY Drive reader"

gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --display-name="same-face-everyday repo" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository == '$REPO' && assertion.ref == 'refs/heads/main'"

gcloud iam service-accounts add-iam-policy-binding "$SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO" \
  >/dev/null

cat <<EOF

Done. Add these two GitHub Actions *variables* (Settings → Secrets and variables → Actions → Variables):

  GCP_WIF_PROVIDER     projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER
  GCP_SERVICE_ACCOUNT  $SA

Then share your Instagram-exports Drive folder with $SA (Viewer),
and paste the folder link in the admin: Settings → Google Drive folder.
EOF
