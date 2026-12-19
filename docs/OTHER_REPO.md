# Running the crew on another repository

The repository must be an npm project on GitHub with tests, and yours (or a fork) so the crew can push branches. Public repositories get SonarQube Cloud free. An old release of a well-tested library gives the most work.

1. **Fork and clone it** next to this repository, with the branch you want to upgrade as the default:

   ```sh
   gh repo fork OWNER/NAME --clone=false
   git clone git@github.com:YOU/NAME.git ../NAME
   # optional: start from an old release
   git -C ../NAME switch -c baseline TAG
   git -C ../NAME push -u origin baseline
   gh repo edit YOU/NAME --default-branch baseline
   ```

2. **Prepare it** (writes files only; pushes nothing):

   ```sh
   npm run init-target -- ../NAME
   ```

   This writes `nightshift.NAME.config.json` here, and a CI workflow and `sonar-project.properties` in the clone if it has none. Check the detected test runner (`mocha`, `jest`, `vitest` or `command`) and add its `args` if your tests need them.

3. **Set up SonarQube Cloud:** import the fork, turn **Automatic Analysis off**, and add the `SONAR_TOKEN` secret to the fork. An existing workflow needs the SonarQube scan step added by hand.

4. **Merge the setup:** commit the new files on a branch, open a PR, check CI passes, and merge it yourself.

5. **Give the GitHub token access** to the fork (contents and pull requests: write, actions: read).

6. **Record the baseline and check:**

   ```sh
   export NIGHTSHIFT_CONFIG=nightshift.NAME.config.json
   git -C ../NAME pull && (cd ../NAME && npm install --ignore-scripts)
   npm run baseline
   npm run nightshift -- plan
   npm run preflight
   ```

7. **Run the night,** alone or after Express:

   ```sh
   unset NIGHTSHIFT_CONFIG
   npm run night -- nightshift.config.json nightshift.NAME.config.json
   ```

Each target has its own state (`runs/state-YOU__NAME`) and its own $10 budget, so two targets can spend $20.
