# Offline assertions against saved aggregate evidence only. No database/API access.
options(stringsAsFactors = FALSE)
root <- 'analysis/outputs/pilot'
read <- function(name) read.csv(file.path(root,paste0(name,'.csv')),fileEncoding='UTF-8')
label <- 'Pilot — feasibility only'
tables <- c('verified_totals','account_contributions','hourly_activity','identifier_coverage',
            'ranking_comparison','ranking_changes','ranking_leaders','top10_artists')
for (name in tables) stopifnot(all(read(name)$dataset_label == label))
s <- read('verified_totals'); a <- read('account_contributions'); h <- read('hourly_activity')
leaders <- read('ranking_leaders'); top <- read('top10_artists'); changes <- read('ranking_changes')
stopifnot(s$unique_listens==566, s$contributing_accounts==15, s$artist_entities==379,
          s$missing_artist_ids==86, s$mapped_listens==471, s$largest_contribution==140,
          sum(a$listens)==566, sum(a$listens>0)==15, nrow(h)==24, sum(h$listens)==566,
          sum(read('identifier_coverage')$listens)==566, nrow(read('ranking_comparison'))==456,
          all(changes$changed_or_absent==c(455,453,431)), nrow(top)==10,
          top$artist_key[1]=='mbid:107d0c22-d051-4d98-8206-4e14de02132a', top$listens[1]==18,
          leaders$artist_key[leaders$equal_account_rank==1]=='mbid:eee14992-d2ab-4c46-b1e2-51080504ba50',
          abs(leaders$equal_account_share[leaders$equal_account_rank==1]-1/15)<1e-12)
charts <- c('hourly_activity','account_contributions','identifier_coverage','ranking_sensitivity','top10_artists')
for (name in charts) {
  f <- file.path(root,paste0(name,'.png'))
  stopifnot(file.exists(f), file.info(f)$size > 0)
}
stopifnot(readLines(file.path(root,'interpretation.txt'),encoding='UTF-8')[1]==label,
          readLines(file.path(root,'R-session.txt'),encoding='UTF-8')[1]==label)
cat('Pilot output checks passed: eight labelled tables, five PNG files, totals, hourly bins and ranking leaders.\n')
