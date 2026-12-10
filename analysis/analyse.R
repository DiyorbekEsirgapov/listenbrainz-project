# Base R only: no packages, API access, database connection or private event inputs.
options(stringsAsFactors = FALSE)
args <- commandArgs(trailingOnly = TRUE)
rank_scores <- function(x) {
  r <- rep(NA_integer_, length(x))
  positive <- x > 0
  r[positive] <- rank(-x[positive], ties.method = "min")
  r
}
top_artists <- function(x, n = 10L) x[head(order(-x$listens, x$artist_key, method = "radix"), n), , drop = FALSE]
if (identical(args, "--self-test")) {
  # SYNTHETIC scores: tied ranks, removed artist, and equal-weight rank reversal.
  stopifnot(isTRUE(all.equal(rank_scores(c(4, 4, 0, 1)), c(1, 1, NA, 3))))
  stopifnot(rank_scores(c(10, 5))[1] == 1, rank_scores(c(.2, .8))[1] == 2)
  fixture <- data.frame(artist_key = c("b", "a", "c"), listens = c(3, 3, 1))
  stopifnot(identical(top_artists(fixture, 2L)$artist_key, c("a", "b")))
  cat("Synthetic R ranking tests passed\n")
  quit(status = 0)
}
if (length(args) != 2) stop("Usage: Rscript analysis/analyse.R INPUT_DIRECTORY OUTPUT_DIRECTORY")
input <- args[1]; output <- args[2]
read <- function(name) read.csv(file.path(input, paste0(name, ".csv")), check.names = FALSE,
                              fileEncoding = "UTF-8", na.strings = "")
m <- read("metadata"); s <- read("summary"); a <- read("accounts")
h <- read("hourly"); artists <- read("artists")
if (normalizePath(input, mustWork = TRUE) == normalizePath(output, mustWork = FALSE)) stop("Separate input and output directories required")
stopifnot(nrow(m) == 1, m$contract_version == 1, m$dataset_kind %in% c("pilot", "assessed", "synthetic"),
          nrow(s) == 1, s$unique_listens > 0, s$contributing_accounts > 1,
          sum(a$listens) == s$unique_listens, sum(h$listens) == s$unique_listens,
          !anyDuplicated(artists$artist_key), all(artists$listens > 0),
          all(artists$without_largest >= 0), all(artists$without_largest <= artists$listens),
          all(artists$mapped_listens >= 0), all(artists$mapped_listens <= artists$listens),
          all(artists$equal_account_share >= 0), all(artists$equal_account_share <= 1))
stopifnot(basename(input) == m$dataset_kind, basename(output) == m$dataset_kind)
start <- as.POSIXct(m$start_utc, format = "%Y-%m-%dT%H:%M:%OSZ", tz = "UTC")
end <- as.POSIXct(m$end_utc, format = "%Y-%m-%dT%H:%M:%OSZ", tz = "UTC")
duration <- as.numeric(difftime(end, start, units = "hours"))
stopifnot(is.finite(duration), duration > 0, identical(as.integer(h$hour_index), seq.int(0L, ceiling(duration)-1L)))
label <- if (m$dataset_kind == "synthetic") "Synthetic integration evidence — not real listens" else if (m$dataset_kind == "pilot") "Pilot — feasibility only" else "Assessed — approved input"
if (m$dataset_kind == "pilot") stopifnot(duration == 24, nrow(h) == 24)
dir.create(output, recursive = TRUE, showWarnings = FALSE)
# Every exported table carries its dataset label, including pilot tables.
write <- function(x, name) write.csv(data.frame(dataset_label = label, x),
  file.path(output, paste0(name, ".csv")), row.names = FALSE, na = "", fileEncoding = "UTF-8")
artists$original_share <- artists$listens / s$unique_listens
artists$without_largest_share <- artists$without_largest / (s$unique_listens - s$largest_contribution)
artists$mapped_share <- if (s$mapped_listens > 0) artists$mapped_listens / s$mapped_listens else NA_real_
artists$original_rank <- rank_scores(artists$listens)
artists$without_largest_rank <- rank_scores(artists$without_largest)
artists$equal_account_rank <- rank_scores(artists$equal_account_share)
artists$mapped_rank <- rank_scores(artists$mapped_listens)
for (variant in c("without_largest", "equal_account", "mapped")) {
  r <- artists[[paste0(variant, "_rank")]]
  artists[[paste0(variant, "_rank_change")]] <- artists$original_rank - r
  artists[[paste0(variant, "_changed")]] <- is.na(r) | r != artists$original_rank
}
artists <- artists[order(artists$original_rank, artists$artist_key), ]
artists$display_label <- ifelse(artists$identity_kind == "identified", paste0("MBID ", artists$label),
                               paste0(artists$label, " [unresolved credit]"))
# Optional aggregate display evidence; keys and ranks still use IDs, never names.
if (file.exists(file.path(input, "artist_labels.csv"))) {
  labels <- read("artist_labels")
  stopifnot(!anyDuplicated(labels$artist_key))
  ix <- match(artists$artist_key, labels$artist_key)
  usable <- !is.na(ix) & !is.na(labels$observed_credit[ix])
  stopifnot(all(artists$listens[usable] == labels$artist_listens[ix[usable]]))
  artists$display_label[usable] <- paste0(labels$observed_credit[ix[usable]], " [observed credit]")
}
write(artists, "ranking_comparison")
changes <- data.frame(variant = c("without_largest", "equal_account", "mapped"),
                     changed_or_absent = vapply(c("without_largest", "equal_account", "mapped"),
                       function(v) sum(artists[[paste0(v, "_changed")]]), integer(1)))
write(changes, "ranking_changes")
write(s, "verified_totals"); write(a, "account_contributions"); write(h, "hourly_activity")
coverage <- data.frame(category = c("Mapped", "Submitted only", "Missing artist ID"),
                      listens = c(s$mapped_listens, s$unique_listens-s$mapped_listens-s$missing_artist_ids,
                                  s$missing_artist_ids))
write(coverage, "identifier_coverage")
png(file.path(output, "hourly_activity.png"), width = 1200, height = 700)
barplot(h$listens, names.arg = h$hour_index, main = paste(label, "\nActivity within the event window"),
        xlab = "Hour since window start (0 = first hour; UTC origin in metadata.csv)", ylab = "Unique eligible listens")
dev.off()
png(file.path(output, "account_contributions.png"), width = 1200, height = 700)
barplot(a$listens, names.arg = a$pseudonym, main = label, ylab = "Unique eligible listens", xlab = "Pseudonymous account")
dev.off()
png(file.path(output, "identifier_coverage.png"), width = 1000, height = 700)
barplot(coverage$listens, names.arg = coverage$category, main = label, ylab = "Unique eligible listens")
dev.off()
png(file.path(output, "ranking_sensitivity.png"), width = 1400, height = 900)
top <- head(artists, 15)
par(mar = c(7, 5, 5, 2))
matplot(seq_len(nrow(top)), cbind(top$original_rank, top$without_largest_rank,
        top$equal_account_rank, top$mapped_rank), type = "b", pch = 1:4, lty = 1:4,
        xaxt = "n", xlab = "Original top 15 artist keys (see ranking_comparison.csv)",
        ylab = "Rank (smaller is higher)", main = label)
axis(1, at = seq_len(nrow(top)), labels = seq_len(nrow(top)))
legend("topleft", c("Original", "Without largest", "Equal active accounts", "Mapped IDs"),
       col = 1:4, pch = 1:4, lty = 1:4, cex = .8)
dev.off()
top10 <- top_artists(artists)
write(top10, "top10_artists")
png(file.path(output, "top10_artists.png"), width = 1500, height = 950)
par(mar = c(6, 28, 5, 3))
shown <- top10[nrow(top10):1L, ]
bars <- barplot(shown$listens, horiz = TRUE, las = 1, cex.names = .9,
  names.arg = paste0("Rank ", shown$original_rank, ": ", shown$display_label),
  xlim = c(0, max(shown$listens)*1.15), main = paste(label, "\nTop 10 artist keys by total listens"),
  xlab = "Artist listen credits (one per distinct artist ID per listen)")
text(shown$listens, bars, labels = shown$listens, pos = 4)
mtext("Ties: competition ranks; cutoff ties use artist key. Names are display credits, not identity keys.", side = 1, line = 4, cex = .8)
dev.off()
leaders <- artists[artists$original_rank == 1 | artists$equal_account_rank == 1,
  c("artist_key", "display_label", "listens", "original_rank", "equal_account_share", "equal_account_rank")]
write(leaders, "ranking_leaders")
writeLines(c(label, paste("Event window:", m$start_utc, "to", m$end_utc, "(end exclusive)"),
  "Original share: artist listen credits / all unique eligible listens; unresolved credited strings retained separately.",
  "Without largest: remove the largest account (ties: pseudonym ascending); divide by remaining eligible listens.",
  "Equal accounts: mean over all active accounts of artist credits / that account's total listens, including unresolved listens.",
  "Mapped: retain mapped artist IDs only; divide by listens with at least one mapped artist ID; submitted-only and unresolved excluded.",
  "A multi-artist listen contributes once to each distinct available artist ID. Shares can sum above 100%.",
  "Ranks use competition ties (1,1,3); zero scores mean absent, not last place. Positive rank change means improvement.",
  "Mapped restriction changes both population and identity quality; compare missing ranks as exclusions, not evidence of unpopularity.",
  "Ambiguous composite events are retained as archived; counts are operational identities, not corrected ground truth.",
  "Hourly counts use elapsed hours from start, not unequal partial calendar-day comparisons.",
  "No inference of feasibility or representativeness from rankings alone; coverage, cohort bias and possible shared ownership remain limits."),
  file.path(output, "interpretation.txt"), useBytes = TRUE)
writeLines(c(label, sub("[[:blank:]]+$", "", capture.output(sessionInfo()))),
           file.path(output, "R-session.txt"), useBytes = TRUE)
cat(label, "— analysis complete\n")
