FROM node:24-bookworm-slim
# Keep in step with "@playwright/test" in package.json: a Playwright release looks for the one Chromium build it was made with.
# CI checks that the two match. The browser goes outside the home folder so it is the same for every user.
ARG PLAYWRIGHT_VERSION=1.66.1
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates procps \
 && npx --yes playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/* /root/.npm
WORKDIR /app
CMD ["sleep", "infinity"]
