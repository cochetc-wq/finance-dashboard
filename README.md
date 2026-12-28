# Mes finances

Lit des relevés bancaires (CSV et PDF) dans le navigateur et montre les dépenses, le budget et la capacité d'épargne. Pas de serveur, aucun envoi de relevés.

- `finance-dashboard.html` : toute l'application en un seul fichier, pour un ordinateur.
- `docs/` : la même application pour une adresse web (GitHub Pages : branche `main`, dossier `/docs`). S'installe sur un iPad et fonctionne hors ligne.
- `demo-statements/` et `test/fixtures/` : données inventées.

Ne jamais ajouter de vrais relevés ni `finance-settings.json` : `.gitignore` bloque les noms habituels.

    npm install && npm test && npm run build
